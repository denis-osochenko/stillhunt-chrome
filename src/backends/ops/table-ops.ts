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
import { jobKey, rowKey } from "@/tracker/keys";
import {
  cleanLabel,
  findLabel,
  SEED_LABELS,
  validateLabel,
} from "@/tracker/labels";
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
import { appendStatuses, listedStatuses, withNewStatus } from "./status-ops";
import type { StatusResult } from "../types";

/** One cell write, 0-based with the header at row 0. A date's value is a LocalDate string. */
export interface CellEdit {
  rowIndex: number;
  columnIndex: number;
  value: string;
  isDate: boolean;
}

export interface TrackerDocument {
  tables: Required<Omit<TrackerTables, "details">> &
    Pick<TrackerTables, "details">;
  /** Conditional-format rules in order; a string is a user rule's formula or description. */
  rules: { ours: boolean; spec: RuleSpec | string }[];
  /** "rowIndex:columnIndex" of the formula cells, 0-based, header row 0, main tab only (board HLD §8.3). */
  formulas?: ReadonlySet<string>;
  /** "rowIndex:columnIndex" (as `formulas`) of user-column cells whose unformatted value is a number or boolean, mapped to the text the sheet shows (board HLD §8.3). */
  typed?: ReadonlyMap<string, string>;
  /** Row number -> key, for rows that company and title do not tell apart (excel LLD §5). */
  keys?: ReadonlyMap<number, string>;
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
    const parsed = parseTracker(doc.tables);
    const { keys } = doc;
    if (keys === undefined) return parsed;
    const rows = parsed.rows.map((r) => {
      const { rowNumber } = r.ref;
      return {
        ...r,
        ref: { key: keys.get(rowNumber) ?? r.ref.key, rowNumber },
      };
    });
    return { ...parsed, rows };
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

function requireLabel(label: string): void {
  const invalid = validateLabel(label);
  if (invalid) throw new TrackerError("SchemaInvalid", invalid);
}

export function insertRow(
  doc: TrackerDocument,
  fields: NewRow,
  today: LocalDate,
  newUnder?: string,
): { doc: TrackerDocument; ref: RowRef; fields: NewRow; added?: LabelDef } {
  // add-page HLD §6: an empty Title is a company-only row.
  if (fields.company.trim() === "") {
    throw new TrackerError("SchemaInvalid", "Company cannot be empty.");
  }
  const { schema, rows } = parseDocument(doc);
  const key = rowKey(fields.company, fields.title);
  if (rows.some((r) => jobKey(r.ref.key) === key))
    throw new TrackerError("Duplicate", "This job is already in the tracker.");
  // A new row is added and updated today, unless the caller passed dates.
  const filled: NewRow = {
    ...fields,
    addedOn: fields.addedOn ?? today,
    updatedOn: fields.updatedOn ?? today,
  };
  // any-status HLD §3.1: only a status the row can hold is added with it.
  const status = fields.status ?? "";
  let added: LabelDef | undefined;
  let base = doc;
  if (
    newUnder !== undefined &&
    status.trim() !== "" &&
    schema.columns.Status !== undefined
  ) {
    requireLabel(status);
    filled.status =
      findLabel(status, listedStatuses(doc))?.label ?? cleanLabel(status);
    ({ doc: base, added } = withNewStatus(doc, status, newUnder));
  }
  const next = structuredClone(base);
  const header = next.tables.main[0] ?? [];
  next.tables.main.splice(
    1,
    0,
    rowToCells(filled, schema.columns, header.length),
  );
  const out = { doc: next, ref: { key, rowNumber: 2 }, fields: filled };
  return added ? { ...out, added } : out;
}

export function setStatus(
  doc: TrackerDocument,
  ref: RowRef,
  label: string,
  expected: string[],
  today: LocalDate,
  newUnder?: string,
): { doc: TrackerDocument; result: StatusResult; edits: CellEdit[] } {
  requireLabel(label);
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
    label: newUnder === undefined ? label : cleanLabel(label),
    today,
    labels: newUnder === undefined ? schema.labels : listedStatuses(doc),
  });
  if (!transition.changed)
    return {
      doc: structuredClone(doc),
      result: { ref: row.ref, transition },
      edits: [],
    };
  const { doc: base, added } = withNewStatus(doc, label, newUnder);
  const result: StatusResult = added
    ? { ref: row.ref, transition, added }
    : { ref: row.ref, transition };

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
  return { doc: applyEdits(base, edits), result, edits };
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

/** Those of `defs` that the list does not have yet, trimmed, each once; a blank list counts as the seed. */
export function unlistedLabels(
  doc: TrackerDocument,
  defs: readonly LabelDef[],
): LabelDef[] {
  const { statuses } = doc.tables;
  const table = isBlankTable(statuses) ? statusesTable(SEED_LABELS) : statuses;
  const known: LabelDef[] = table
    .slice(1)
    .map((r) => ({ label: text(r[0]), category: "" }));
  const fresh: LabelDef[] = [];
  for (const d of defs) {
    const label = d.label.trim();
    if (findLabel(label, known)) continue;
    known.push({ label, category: d.category });
    fresh.push({ label, category: d.category });
  }
  return fresh;
}

export function addLabels(
  doc: TrackerDocument,
  defs: LabelDef[],
): TrackerDocument {
  for (const d of defs) requireLabel(d.label);
  const next = structuredClone(doc);
  if (isBlankTable(next.tables.statuses))
    next.tables.statuses = statusesTable(SEED_LABELS);
  next.tables.statuses = appendStatuses(
    next.tables.statuses,
    unlistedLabels(doc, defs),
  );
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
  return { doc: next, order };
}
