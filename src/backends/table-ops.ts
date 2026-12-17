/**
 * Pure write semantics over in-memory tables. Used by the memory backend. Every function
 * returns a new document and never mutates its input; failures throw
 * TrackerError and produce no document.
 */
import { categoriesTable, SEED_CATEGORIES } from "../tracker/categories";
import {
  formattingVersion,
  headerWidth,
  ruleSpecs,
  type RuleSpec,
} from "../tracker/colors";
import { mapHeader, STANDARD_COLUMNS } from "../tracker/columns";
import { toLocalDate } from "../tracker/dates";
import { fold, rowKey } from "../tracker/keys";
import { SEED_LABELS, findLabel, validateLabel } from "../tracker/labels";
import {
  parseTracker,
  SchemaError,
  type Cell,
  type TrackerTables,
} from "../tracker/parse";
import { resolveRow, rowToCells, type NewRow } from "../tracker/rows";
import {
  isValidFreshHours,
  SEED_SETTINGS,
  SETTING_KEYS,
  type SettingKey,
} from "../tracker/settings";
import { sortOrder } from "../tracker/sort";
import { setStatusTransition } from "../tracker/status";
import { settingsTable, statusesTable } from "../tracker/tabs";
import type {
  LabelDef,
  LocalDate,
  RowRef,
  StandardColumn,
  StatusMode,
  TrackerRow,
} from "../tracker/types";
import { TrackerError } from "../errors";
import type { CellChanges, CellValues, StatusResult } from "./types";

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
}

const text = (c: Cell | undefined): string => String(c ?? "").trim();
export const isBlankTable = (t: Cell[][]): boolean =>
  t.every((r) => r.every((c) => text(c) === ""));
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

/** Current cell value as compared against `expected`; date columns compare as LocalDate. */
function currentValue(
  doc: TrackerDocument,
  row: TrackerRow,
  columns: Partial<Record<StandardColumn, number>>,
  col: StandardColumn,
): string {
  const i = columns[col];
  if (i === undefined) return "";
  const cell = doc.tables.main[row.ref.rowNumber - 1]?.[i];
  if (DATE_COLUMNS.includes(col))
    return toLocalDate(cell ?? null) ?? text(cell);
  return text(cell);
}

/** A new tracker's Settings tab (add-page HLD §6). */
const seededSettings = (): Cell[][] =>
  settingsTable({ statusMode: "single", ...SEED_SETTINGS });

function upsertSetting(
  settings: Cell[][],
  key: string,
  value: string,
): Cell[][] {
  if (isBlankTable(settings)) {
    return upsertSetting(seededSettings(), key, value);
  }
  const out = settings.map((r) => [...r]);
  const row = out.find((r) => fold(r[0]) === fold(key));
  if (row) {
    while (row.length < 2) row.push("");
    row[1] = value;
  } else {
    out.push([key, value]);
  }
  return out;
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
  const same =
    expected.length === row.status.length &&
    expected.every((e, i) => fold(e) === fold(row.status[i] ?? ""));
  if (!same)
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

export function updateCells(
  doc: TrackerDocument,
  ref: RowRef,
  changes: CellChanges,
  expected: CellValues,
): { doc: TrackerDocument; edits: CellEdit[] } {
  if (changes.Status !== undefined)
    throw new TrackerError("SchemaInvalid", "Use setStatus to change Status.");
  const { schema, rows } = parseDocument(doc);
  const row = resolveRef(rows, ref);
  const current: CellValues = {};
  let conflict = false;
  for (const col of Object.keys(expected) as StandardColumn[]) {
    const want = expected[col];
    if (want === undefined) continue;
    const have = currentValue(doc, row, schema.columns, col);
    current[col] = have;
    if (have !== want.trim()) conflict = true;
  }
  if (conflict)
    throw new TrackerError(
      "Conflict",
      "The row changed since it was read.",
      current,
    );

  const edits: CellEdit[] = [];
  for (const col of Object.keys(changes) as StandardColumn[]) {
    const v = changes[col];
    const i = schema.columns[col];
    if (v !== undefined && i !== undefined)
      edits.push({
        rowIndex: row.ref.rowNumber - 1,
        columnIndex: i,
        value: v,
        isDate: DATE_COLUMNS.includes(col),
      });
  }
  return { doc: applyEdits(doc, edits), edits };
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

/** add-page HLD §6: one validated Settings row. */
export function setSetting(
  doc: TrackerDocument,
  key: SettingKey,
  value: string,
): TrackerDocument {
  let stored = value.trim();
  if (key === "defaultStatus" && stored !== "") {
    const match = findLabel(stored, parseDocument(doc).schema.labels);
    if (match === undefined)
      throw new TrackerError(
        "SchemaInvalid",
        `"${stored}" is not a known status.`,
      );
    stored = match.label;
  } else if (key === "freshHours" && !isValidFreshHours(stored)) {
    throw new TrackerError(
      "SchemaInvalid",
      "The fresh posts window must be a whole number of hours from 1 to 168.",
    );
  }
  const next = structuredClone(doc);
  next.tables.settings = upsertSetting(
    next.tables.settings,
    SETTING_KEYS[key],
    stored,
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
  return { doc: next, order };
}
