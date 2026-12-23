/**
 * Pure write semantics over in-memory tables. Used by the memory backend. Every function
 * returns a new document and never mutates its input; failures throw
 * TrackerError and produce no document.
 */
import { categoriesTable, SEED_CATEGORIES } from "@/tracker/categories";
import {
  formattingVersion,
  headerWidth,
  ruleSpecs,
  type RuleSpec,
} from "@/tracker/colors";
import { mapHeader, STANDARD_COLUMNS } from "@/tracker/columns";
import { rowKey } from "@/tracker/keys";
import { SEED_LABELS, findLabel, validateLabel } from "@/tracker/labels";
import {
  parseTracker,
  SchemaError,
  type Cell,
  type TrackerTables,
} from "@/tracker/parse";
import { resolveRow, rowToCells, type NewRow } from "@/tracker/rows";
import { SETTING_KEYS, type SettingKey } from "@/tracker/settings";
import { sortOrder } from "@/tracker/sort";
import { sameChain, setStatusTransition } from "@/tracker/status";
import { statusesTable } from "@/tracker/tabs";
import type {
  LabelDef,
  LocalDate,
  RowRef,
  StandardColumn,
  StatusMode,
  TrackerRow,
} from "@/tracker/types";
import { TrackerError } from "@/errors";
import {
  isBlankTable,
  normalizeSetting,
  seededSettings,
  upsertSetting,
} from "./settings-ops";
import type { StatusResult } from "../types";

/** One cell write, 0-based with the header at row 0. A date's value is a LocalDate string. */
export interface CellEdit {
  rowIndex: number;
  columnIndex: number;
  value: string;
  isDate: boolean;
}

export interface TrackerDocument {
  tables: Required<TrackerTables>;
  /** Conditional-format rules in order; a string is a user rule's formula or description. */
  rules: { ours: boolean; spec: RuleSpec | string }[];
  /** "rowIndex:columnIndex" of the formula cells, 0-based, header row 0, main tab only (board HLD §8.3). */
  formulas?: ReadonlySet<string>;
  /** "rowIndex:columnIndex" (as `formulas`) of user-column cells whose unformatted value is a number or boolean, mapped to the text the sheet shows; the Excel reader sets it, and a cell without an entry shows its raw value (board HLD §8.3). */
  typed?: ReadonlyMap<string, string>;
  /**
   * Excel files only: for each main row, the index of that row in the document as read (null for a row
   * added since). Set by the file reader, kept by sortDocument and insertRow, so a writer can tell where
   * each row went (excel PRD §5). Absent on other backends' documents.
   */
  origin?: readonly (number | null)[];
}

/** A "rowIndex:columnIndex" key after its rows moved: `newRowOf` maps an old row to its new one. */
function movedKey(key: string, newRowOf: (row: number) => number): string {
  const sep = key.indexOf(":");
  return `${newRowOf(Number(key.slice(0, sep)))}${key.slice(sep)}`;
}

/** The formula positions of a document after its rows moved: `newRowOf` maps an old row to its new one. */
function movedFormulas(
  formulas: ReadonlySet<string> | undefined,
  newRowOf: (row: number) => number,
): Set<string> | undefined {
  if (formulas === undefined) return undefined;
  return new Set([...formulas].map((key) => movedKey(key, newRowOf)));
}

/** The typed cells' text after its rows moved, keyed as `movedFormulas` keys the formulas. */
function movedTyped(
  typed: ReadonlyMap<string, string> | undefined,
  newRowOf: (row: number) => number,
): Map<string, string> | undefined {
  if (typed === undefined) return undefined;
  return new Map(
    [...typed].map(([key, text]) => [movedKey(key, newRowOf), text]),
  );
}

const text = (c: Cell | undefined): string => String(c ?? "").trim();
export { isBlankTable };
/** The columns that hold dates. */
export const DATE_COLUMNS: readonly StandardColumn[] = [
  "Added on",
  "Updated on",
];

/** parseTracker with SchemaError converted to TrackerError. */
export function parseDocument(
  doc: TrackerDocument,
): ReturnType<typeof parseTracker> {
  try {
    return parseTracker(doc.tables);
  } catch (e) {
    if (e instanceof SchemaError)
      throw new TrackerError("SchemaInvalid", e.message);
    throw e;
  }
}

/** resolveRow with its failure codes turned into TrackerError. */
export function resolveRef(rows: TrackerRow[], ref: RowRef): TrackerRow {
  const r = resolveRow(rows, ref);
  if (!r.ok)
    throw new TrackerError(
      r.code,
      r.code === "RowNotFound" ? "The row is gone." : "The row appears twice.",
    );
  return r.row;
}

/** A clone of the document with the edits applied to main, padding short rows. */
export function applyEdits(
  doc: TrackerDocument,
  edits: CellEdit[],
): TrackerDocument {
  const next = structuredClone(doc);
  for (const e of edits) {
    const row = next.tables.main[e.rowIndex];
    if (row === undefined)
      throw new TrackerError("RowNotFound", "The row is gone.");
    while (row.length < e.columnIndex) row.push("");
    row[e.columnIndex] = e.value;
  }
  return next;
}

export function insertRow(
  doc: TrackerDocument,
  fields: NewRow,
  today: LocalDate,
): { doc: TrackerDocument; ref: RowRef; fields: NewRow } {
  // add-page HLD §6: an empty Title is a company-only row.
  if (fields.company.trim() === "") {
    throw new TrackerError("SchemaInvalid", "Company cannot be empty.");
  }
  const { schema, rows } = parseDocument(doc);
  const key = rowKey(fields.company, fields.title);
  if (rows.some((r) => r.ref.key === key))
    throw new TrackerError("Duplicate", "This job is already in the tracker.");
  // A new row is added and updated today, unless the caller passed dates.
  const filled: NewRow = {
    ...fields,
    addedOn: fields.addedOn ?? today,
    updatedOn: fields.updatedOn ?? today,
  };
  const next = structuredClone(doc);
  const header = next.tables.main[0] ?? [];
  next.tables.main.splice(
    1,
    0,
    rowToCells(filled, schema.columns, header.length),
  );
  // The new row sits at index 1: every formula below it moves down one row.
  const insertedAbove = (r: number): number => (r >= 1 ? r + 1 : r);
  const formulas = movedFormulas(next.formulas, insertedAbove);
  if (formulas !== undefined) next.formulas = formulas;
  const typed = movedTyped(next.typed, insertedAbove);
  if (typed !== undefined) next.typed = typed;
  if (doc.origin !== undefined)
    next.origin = [...doc.origin.slice(0, 1), null, ...doc.origin.slice(1)];
  return { doc: next, ref: { key, rowNumber: 2 }, fields: filled };
}

export function setStatus(
  doc: TrackerDocument,
  ref: RowRef,
  label: string,
  expected: string[],
  today: LocalDate,
): { doc: TrackerDocument; result: StatusResult; edits: CellEdit[] } {
  const invalid = validateLabel(label);
  if (invalid) throw new TrackerError("SchemaInvalid", invalid);
  const { schema, rows } = parseDocument(doc);
  const statusCol = schema.columns.Status;
  if (statusCol === undefined)
    throw new TrackerError(
      "SchemaInvalid",
      'The tracker has no "Status" column.',
    );
  const row = resolveRef(rows, ref);
  const rawCell = doc.tables.main[row.ref.rowNumber - 1]?.[statusCol];
  const cell = text(rawCell);
  if (!sameChain(expected, row.status))
    throw new TrackerError(
      "Conflict",
      "The status changed since it was read.",
      { Status: cell },
    );

  const transition = setStatusTransition({
    mode: schema.statusMode,
    cell: String(rawCell ?? ""),
    label,
    today,
    labels: schema.labels,
  });
  const result: StatusResult = { ref: row.ref, transition };
  if (!transition.changed)
    return { doc: structuredClone(doc), result, edits: [] };

  const rowIndex = row.ref.rowNumber - 1;
  const edits: CellEdit[] = [
    {
      rowIndex,
      columnIndex: statusCol,
      value: transition.newCell,
      isDate: false,
    },
  ];
  const updatedCol = schema.columns["Updated on"];
  if (updatedCol !== undefined)
    edits.push({
      rowIndex,
      columnIndex: updatedCol,
      value: transition.updatedOn,
      isDate: true,
    });
  return { doc: applyEdits(doc, edits), result, edits };
}

/** Width up to the last non-blank cell of a row. */
function usedWidth(row: Cell[] | undefined): number {
  const r = row ?? [];
  let n = r.length;
  while (n > 0 && text(r[n - 1]) === "") n--;
  return n;
}

/**
 * Where new columns go: after the last non-blank header cell and after the
 * widest data row, so user data under a blank header never gets a label.
 */
export function appendColumnIndex(main: Cell[][]): number {
  return main.reduce((w, r) => Math.max(w, usedWidth(r)), 0);
}

export function ensureSchema(doc: TrackerDocument): TrackerDocument {
  const next = structuredClone(doc);
  const header = next.tables.main[0] ?? [];
  const { missing } = mapHeader(header);
  if (missing.length > 0) {
    const start = appendColumnIndex(next.tables.main);
    const kept = header.slice(0, start);
    while (kept.length < start) kept.push("");
    const merged: Cell[] = [
      ...kept,
      ...STANDARD_COLUMNS.filter((c) => missing.includes(c)),
    ];
    if (next.tables.main.length === 0) next.tables.main.push(merged);
    else next.tables.main[0] = merged;
  }
  if (isBlankTable(next.tables.statuses))
    next.tables.statuses = statusesTable(SEED_LABELS);
  if (isBlankTable(next.tables.categories))
    next.tables.categories = categoriesTable(SEED_CATEGORIES);
  if (isBlankTable(next.tables.settings))
    next.tables.settings = seededSettings();
  return next;
}

/** The doc with blank Statuses and Categories tabs replaced by the seed (a header-only tab stays). */
export function withSeedTabs(doc: TrackerDocument): TrackerDocument {
  const statuses = isBlankTable(doc.tables.statuses);
  const categories = isBlankTable(doc.tables.categories);
  if (!statuses && !categories) return doc;
  const next = structuredClone(doc);
  if (statuses) next.tables.statuses = statusesTable(SEED_LABELS);
  if (categories) next.tables.categories = categoriesTable(SEED_CATEGORIES);
  return next;
}

export function ensureFormatting(input: TrackerDocument): TrackerDocument {
  const doc = withSeedTabs(input);
  const { schema } = parseDocument(doc);
  const statusCol = schema.columns.Status;
  if (statusCol === undefined)
    throw new TrackerError(
      "SchemaInvalid",
      'The tracker has no "Status" column.',
    );
  const next = structuredClone(doc);
  next.rules = [
    ...next.rules.filter((r) => !r.ours),
    ...ruleSpecs(schema.labels, schema.categories).map((spec) => ({
      ours: true,
      spec,
    })),
  ];
  next.tables.settings = upsertSetting(
    next.tables.settings,
    "Formatting version",
    formattingVersion(
      schema.labels,
      statusCol,
      schema.categories,
      headerWidth(next.tables.main[0] ?? []),
    ),
  );
  return next;
}

export function setStatusMode(
  doc: TrackerDocument,
  mode: StatusMode,
): TrackerDocument {
  const next = structuredClone(doc);
  next.tables.settings = upsertSetting(
    next.tables.settings,
    "Status mode",
    mode === "history" ? "History" : "Single",
  );
  return next;
}

/** add-page HLD §6, board HLD §9.1: one validated Settings row (value trimmed). */
export function setSetting(
  doc: TrackerDocument,
  key: SettingKey,
  value: string,
): TrackerDocument {
  // Only the keys that match against sheet content need the parsed schema.
  const schema =
    key === "defaultStatus" || key === "boardColumns"
      ? parseDocument(doc).schema
      : { labels: [], categories: [] };
  const next = structuredClone(doc);
  next.tables.settings = upsertSetting(
    next.tables.settings,
    SETTING_KEYS[key],
    normalizeSetting(key, value, schema),
  );
  return next;
}

export function addLabels(
  doc: TrackerDocument,
  defs: LabelDef[],
): TrackerDocument {
  for (const d of defs) {
    const invalid = validateLabel(d.label);
    if (invalid) throw new TrackerError("SchemaInvalid", invalid);
  }
  const next = structuredClone(doc);
  if (isBlankTable(next.tables.statuses))
    next.tables.statuses = statusesTable(SEED_LABELS);
  const statuses = next.tables.statuses;
  const known: LabelDef[] = statuses
    .slice(1)
    .map((r) => ({ label: text(r[0]), category: "" }));
  for (const d of defs) {
    const label = d.label.trim();
    if (findLabel(label, known)) continue;
    known.push({ label, category: d.category });
    statuses.push([label, d.category]);
  }
  return next;
}

/**
 * The doc with its main data rows in sorted order (category, then Updated on
 * newest first); `order` is null when nothing moved. Rows below the last
 * non-blank row stay put.
 */
export function sortDocument(doc: TrackerDocument): {
  doc: TrackerDocument;
  order: number[] | null;
} {
  const { schema } = parseDocument(doc);
  const order = sortOrder(
    doc.tables.main,
    schema.columns,
    schema.labels,
    schema.categories,
  );
  if (order === null) return { doc, order };
  const next = structuredClone(doc);
  const data = doc.tables.main.slice(1);
  next.tables.main.splice(
    1,
    order.length,
    ...order.map((i) => structuredClone(data[i] as Cell[])),
  );
  // Row r (1-based, header is 0) of the new order came from row order[r - 1] + 1.
  const newRow = new Map<number, number>();
  order.forEach((from, i) => newRow.set(from + 1, i + 1));
  const rowOf = (r: number): number => newRow.get(r) ?? r;
  const formulas = movedFormulas(doc.formulas, rowOf);
  if (formulas !== undefined) next.formulas = formulas;
  const typed = movedTyped(doc.typed, rowOf);
  if (typed !== undefined) next.typed = typed;
  if (doc.origin !== undefined) {
    const origin = [...doc.origin];
    order.forEach((from, i) => {
      origin[i + 1] = doc.origin?.[from + 1] ?? null;
    });
    next.origin = origin;
  }
  return { doc: next, order };
}
