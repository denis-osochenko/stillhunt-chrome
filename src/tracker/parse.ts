import { parseCategories } from "./categories";
import { columnNames } from "./column-names";
import { mapHeader } from "./columns";
import { toLocalDate } from "./dates";
import { parseDetails } from "./details";
import { fold, rowKey } from "./keys";
import { parseStatus } from "./status";
import { parseSettings, parseStatuses } from "./tabs";
import type { StandardColumn, TrackerRow, TrackerSchema } from "./types";

export type Cell = string | number | boolean | null;

export interface TrackerTables {
  main: Cell[][];
  statuses?: Cell[][];
  settings?: Cell[][];
  categories?: Cell[][];
  details?: Cell[][];
}

export class SchemaError extends Error {
  readonly code = "SchemaInvalid";
  constructor(message: string) {
    super(message);
    this.name = "SchemaError";
  }
}

const text = (c: Cell | undefined): string => String(c ?? "").trim();

export function parseTracker(t: TrackerTables): {
  schema: TrackerSchema;
  rows: TrackerRow[];
  unknownLabels: string[];
  missingColumns: StandardColumn[];
} {
  const header = t.main[0] ?? [];
  const { columns, extraHeaders, missing } = mapHeader(header);
  if (columns.Company === undefined || columns.Title === undefined) {
    throw new SchemaError('The tracker needs "Company" and "Title" columns.');
  }
  const categories = parseCategories(t.categories ?? []);
  const labels = parseStatuses(t.statuses ?? [], categories);
  const parsedSettings = parseSettings(t.settings ?? []);
  // Only defined keys are copied, so schema.settings stays plain JSON: an
  // absent row leaves the key absent, never undefined-valued (add-page HLD §6).
  const settings: {
    defaultStatus?: string;
    freshHours?: string;
    boardColumns?: string;
    staleDays?: string;
    linkedinPages?: string;
  } = {};
  for (const key of [
    "defaultStatus",
    "freshHours",
    "boardColumns",
    "staleDays",
    "linkedinPages",
  ] as const) {
    const v = parsedSettings[key];
    if (v !== undefined) settings[key] = v;
  }
  const schema: TrackerSchema = {
    columns,
    extraHeaders,
    statusMode: parsedSettings.statusMode,
    labels,
    categories,
    settings,
  };
  const details = parseDetails(t.details ?? []);
  if (details !== null) schema.details = details;
  // User columns by parsed name (repeats "Foo (2)"), in column order; shared with the
  // backends' header-keyed writes (board HLD §8.3).
  const standardAt = new Set(Object.values(columns));
  const extraIdx = [...columnNames(header)]
    .filter(([, i]) => !standardAt.has(i))
    .map(([h, i]) => ({ h, i }));
  const get = (r: Cell[], col: StandardColumn): Cell | undefined => {
    const i = columns[col];
    return i === undefined ? undefined : r[i];
  };
  const rows: TrackerRow[] = [];
  const unknownLabels: string[] = [];
  const seen = new Set<string>();
  t.main.slice(1).forEach((r, idx) => {
    const company = text(get(r, "Company"));
    const title = text(get(r, "Title"));
    if (company === "" && title === "") return;
    const { chain, unknown } = parseStatus(text(get(r, "Status")), labels);
    for (const u of unknown) {
      if (!seen.has(fold(u))) {
        seen.add(fold(u));
        unknownLabels.push(u);
      }
    }
    const row: TrackerRow = {
      ref: { key: rowKey(company, title), rowNumber: idx + 2 },
      company,
      title,
      status: chain,
      extra: {},
    };
    const opt = (col: StandardColumn): string | undefined => {
      const v = text(get(r, col));
      return v === "" ? undefined : v;
    };
    const link = opt("Link");
    if (link !== undefined) row.link = link;
    const salary = opt("Salary");
    if (salary !== undefined) row.salary = salary;
    const notes = opt("Notes");
    if (notes !== undefined) row.notes = notes;
    const addedOn = toLocalDate(get(r, "Added on") ?? null);
    if (addedOn !== undefined) row.addedOn = addedOn;
    const updatedOn = toLocalDate(get(r, "Updated on") ?? null);
    if (updatedOn !== undefined) row.updatedOn = updatedOn;
    // fromEntries defines own properties, so a "__proto__" header stays an
    // ordinary key instead of hitting the prototype setter.
    const entries: [string, string][] = [];
    for (const { h, i } of extraIdx) entries.push([h, text(r[i])]);
    row.extra = Object.fromEntries(entries);
    rows.push(row);
  });
  return { schema, rows, unknownLabels, missingColumns: missing };
}
