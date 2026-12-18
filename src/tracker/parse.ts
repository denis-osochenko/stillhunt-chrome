import { parseCategories } from "./categories";
import { mapHeader } from "./columns";
import { toLocalDate } from "./dates";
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
  } = {};
  for (const key of [
    "defaultStatus",
    "freshHours",
    "boardColumns",
    "staleDays",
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
  // Repeated extra headers keep every column: first occurrence plain, later
  // ones suffixed " (2)", " (3)"… in column order.
  const extraSeen = new Map<string, number>();
  const extraIdx = extraHeaders.map((h) => {
    const n = (extraSeen.get(h) ?? 0) + 1;
    extraSeen.set(h, n);
    let seen = 0;
    let i = -1;
    for (let j = 0; j < header.length; j++) {
      if (text(header[j]) === h) {
        seen += 1;
        if (seen === n) {
          i = j;
          break;
        }
      }
    }
    return { h: n === 1 ? h : `${h} (${n})`, i };
  });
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
