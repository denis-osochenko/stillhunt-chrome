/** The user's details, kept in the My details tab (my-details HLD §1): names, limits, reading, and changes to a list in memory. */
import { fold } from "./keys";
import type { Cell } from "./parse";

export const DETAILS_TITLE = "My details";

/** The names a new tab starts with, in order. */
export const DETAIL_NAMES = [
  "Full name",
  "Email",
  "Phone",
  "LinkedIn",
  "GitHub",
  "Website",
] as const;

export const DETAIL_LIMITS = { name: 40, value: 500 } as const;

export interface Detail {
  name: string;
  /** As stored in the sheet; "" without one. */
  value: string;
}

/** A removed row, kept by the worker to undo the removal (my-details HLD §4.7). */
export interface RemovedDetail {
  name: string;
  value: string;
  /** The detail above it; null when it was the first. */
  after: string | null;
  /** Rows without a counted detail between `after` and the row. */
  skip: number;
  /** Row index in the tab, header 0; used when `after` is gone. */
  row: number;
  /** Rows that still have the name after the removal. */
  others: number;
  /** The tab's heading row then: the columns may move before the row comes back. */
  header: string[];
  /** The row's cells in the backend's own format; nobody else reads them. */
  cells: unknown[];
}

/** What a rename saw of its row before it wrote; a repeat knows the row by it (my-details HLD §4.2). */
export interface RenamedDetail {
  /** Rows that still have the old name after the rename. */
  others: number;
  /** The row's cells but its name, as text, without blank ends. */
  rest: string[];
}

/** One change to the list; it applies to the row that has `name` when it is written (my-details HLD §4.1). */
export type DetailChange = (
  | { kind: "add"; name: string; value: string }
  | { kind: "rename"; name: string; to: string }
  | { kind: "setValue"; name: string; value: string }
  | { kind: "remove"; name: string }
  /** `follows` is the removal; the rest is what the page knows of the row, for a removal that kept nothing. */
  | { kind: "restore"; name: string; value: string; after: string | null }
) & {
  /** The page's own id of the change. */
  id?: string;
  /** The id of the change that this one builds on: the add or rename that gave the row its name (my-details HLD §4.9). */
  follows?: string;
};

const text = (c: Cell | undefined): string => String(c ?? "").trim();

/** A new tab: the header and the predefined names, no values. */
export const detailsTable = (): string[][] => [
  ["Name", "Value"],
  ...DETAIL_NAMES.map((name) => [name, ""]),
];

export const isBlankDetails = (table: readonly Cell[][] | undefined): boolean =>
  (table ?? []).every((r) => r.every((c) => text(c) === ""));

/** The two columns by their headings; a missing heading takes the first free column (my-details HLD §4.3). */
export function detailColumns(header: readonly Cell[] = []): {
  name: number;
  value: number;
} {
  const at = (title: string) => header.findIndex((c) => fold(c) === title);
  let name = at("name");
  let value = at("value");
  if (name < 0) name = value === 0 ? 1 : 0;
  if (value < 0) value = name === 0 ? 1 : 0;
  return { name, value };
}

/** The rows that count, with their row index in the table (header 0): named, and the first of their name. */
export function detailRows(
  table: readonly Cell[][],
): Array<Detail & { row: number }> {
  const col = detailColumns(table[0]);
  const seen = new Set<string>();
  const out: Array<Detail & { row: number }> = [];
  table.forEach((cells, row) => {
    const name = text(cells[col.name]);
    const key = fold(name);
    if (row === 0 || key === "" || seen.has(key)) return;
    seen.add(key);
    const raw = String(cells[col.value] ?? "");
    out.push({ name, value: raw.trim() === "" ? "" : raw, row });
  });
  return out;
}

/** The list of a tab; a missing or blank tab has the predefined names, one with only a header has none. */
export function parseDetails(table: readonly Cell[][] | undefined): Detail[] {
  const from = isBlankDetails(table) ? detailsTable() : (table ?? []);
  return detailRows(from).map(({ name, value }) => ({ name, value }));
}

export const findDetail = <T extends Detail>(
  list: readonly T[],
  name: string,
): T | undefined => list.find((d) => fold(d.name) === fold(name));

/** The text to store for typed text: trimmed, on one line. */
export const cleanDetailText = (typed: string): string =>
  typed.replace(/\s*[\r\n]+\s*/g, " ").trim();

export const takenText = (name: string): string =>
  `“${name}” is already in the list.`;
export const goneText = (name: string): string =>
  `“${name}” is no longer in your sheet.`;

/** Why a cleaned name cannot be stored next to `others`; null when it can. */
export function nameProblem(
  name: string,
  others: readonly Detail[],
): string | null {
  if (fold(name) === "") return "Give this detail a name.";
  if (name.length > DETAIL_LIMITS.name)
    return `Use at most ${DETAIL_LIMITS.name} characters for a name.`;
  const taken = findDetail(others, name);
  return taken ? takenText(taken.name) : null;
}

export const valueProblem = (value: string): string | null =>
  value.length > DETAIL_LIMITS.value
    ? `Use at most ${DETAIL_LIMITS.value} characters for a value.`
    : null;

/** The list after one change; a change that does not fit leaves the list as it is. */
function applyChange(list: readonly Detail[], c: DetailChange): Detail[] {
  const at = (name: string) =>
    list.findIndex((d) => fold(d.name) === fold(name));
  const edit = (i: number, part: Partial<Detail>) =>
    list.map((d, k) => (k === i ? { ...d, ...part } : d));
  switch (c.kind) {
    case "add":
      return at(c.name) < 0
        ? [...list, { name: c.name, value: c.value }]
        : [...list];
    case "rename": {
      const i = at(c.name);
      const taken = at(c.to);
      return i < 0 || (taken >= 0 && taken !== i)
        ? [...list]
        : edit(i, { name: c.to });
    }
    case "setValue":
      return edit(at(c.name), { value: c.value });
    case "remove":
      return list.filter((_, k) => k !== at(c.name));
    case "restore": {
      const { name, value, after } = c;
      if (at(name) >= 0) return [...list];
      const above = after === null ? -1 : at(after);
      const place = after !== null && above < 0 ? list.length : above + 1;
      return [...list.slice(0, place), { name, value }, ...list.slice(place)];
    }
  }
}

/** Whether the list shows the change as done. False when in doubt: another row may have a name as well. */
export function isApplied(list: readonly Detail[], c: DetailChange): boolean {
  if (c.kind === "remove") return !findDetail(list, c.name);
  if (c.kind !== "rename") return findDetail(list, c.name)?.value === c.value;
  const row = findDetail(list, c.to);
  const old = findDetail(list, c.name);
  return row?.name === c.to && (old === undefined || old === row);
}

/** The list after `changes`, in order. Running the same changes again does no harm. */
export const applyChanges = (
  list: readonly Detail[],
  changes: readonly DetailChange[],
): Detail[] => changes.reduce<Detail[]>(applyChange, [...list]);
