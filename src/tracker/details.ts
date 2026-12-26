/** My details: names and values the user pastes often, one row each in a tab of the sheet (my-details HLD §3). */
import { fold } from "./keys";
import type { Cell } from "./parse";

export const DETAILS_TITLE = "My details";

/** The names a new tab starts with, in order; ordinary details otherwise. */
export const PREDEFINED_DETAILS: readonly string[] = [
  "Full name",
  "Email",
  "Phone",
  "LinkedIn",
  "GitHub",
  "Website",
];

export const MAX_DETAIL_NAME = 40;
export const MAX_DETAIL_VALUE = 500;

export interface Detail {
  name: string;
  /** Text exactly as the sheet holds it; "" = not filled in. */
  value: string;
}

/** What `remove` took out, so `restore` can put it back (my-details HLD §3). */
export interface RemovedDetail {
  name: string;
  value: string;
  /** The detail above it; null when it was the first. */
  after: string | null;
  /** Rows from that detail (or the header) down to it: 1 = directly below, more when ignored rows sit between. */
  gap: number;
  /** The row's other cells by column; null for Name and Value. */
  cells: Cell[];
  /** How many ignored rows with the same name stayed; absent = none. */
  repeats?: number;
  /** The whole row as the backend stores it (formulas, formats, notes), Name and Value included; absent when it is not known. */
  styled?: (object | null)[];
}

/** One change of the list. A row is named by its detail, never by its number: the sheet may have changed. */
export type DetailChange =
  | { kind: "add"; name: string; value: string }
  | { kind: "rename"; name: string; to: string }
  | { kind: "setValue"; name: string; value: string }
  | { kind: "remove"; name: string }
  | { kind: "restore"; removed: RemovedDetail };

/** Kept with a change that was sent to the sheet, whose answer can get lost (my-details HLD §4). */
export interface SentChange {
  /** The row it takes out; null when it takes none. */
  removed: RemovedDetail | null;
}

/** The detail a change is about, by the name the sheet has for it. */
export const detailName = (c: DetailChange): string =>
  c.kind === "restore" ? c.removed.name : c.name;

/** Text for one cell: trimmed, line breaks as spaces. */
export const oneLine = (s: string): string =>
  s.replace(/\s*[\r\n]+\s*/g, " ").trim();

const HEADER = ["Name", "Value"] as const;

/** The columns of Name and Value by header text; A and B when either header is missing. */
export function detailColumns(table: Cell[][]): {
  name: number;
  value: number;
} {
  const header = (table[0] ?? []).map(fold);
  const [name, value] = HEADER.map((h) => header.indexOf(fold(h)));
  return name === undefined || value === undefined || name < 0 || value < 0
    ? { name: 0, value: 1 }
    : { name, value };
}

/** A new tab: the header and the predefined names without values. */
export function seedDetailsTable(): string[][] {
  return [[...HEADER], ...PREDEFINED_DETAILS.map((name) => [name, ""])];
}

/** A detail and the table row (header = 0) it was read from. */
export type PlacedDetail = Detail & { row: number };

/** The details of a tab in row order: a row without a name is ignored, and so is a repeated name. */
export function placedDetails(table: Cell[][]): PlacedDetail[] {
  const at = detailColumns(table);
  const seen = new Set<string>();
  const out: PlacedDetail[] = [];
  table.forEach((cells, row) => {
    if (row === 0) return;
    const name = oneLine(String(cells[at.name] ?? ""));
    const key = fold(name);
    if (key === "" || seen.has(key)) return;
    seen.add(key);
    out.push({ name, value: String(cells[at.value] ?? ""), row });
  });
  return out;
}

export function parseDetails(table: Cell[][]): Detail[] {
  return placedDetails(table).map(({ name, value }) => ({ name, value }));
}

const isBlank = (table: Cell[][]): boolean =>
  table.every((r) => r.every((c) => String(c ?? "").trim() === ""));

/** What the user sees: a missing or blank tab reads as the predefined names without values. */
export function detailsOf(table: Cell[][] | undefined): Detail[] {
  return parseDetails(
    table === undefined || isBlank(table) ? seedDetailsTable() : table,
  );
}

export function findDetail<T extends Detail>(
  list: readonly T[],
  name: string,
): T | undefined {
  const key = fold(name);
  return list.find((d) => fold(d.name) === key);
}

/** Why `name` cannot be used beside `others`, or null. */
export function nameProblem(
  name: string,
  others: readonly Detail[],
): string | null {
  if (fold(name) === "") return "Give this detail a name.";
  if (oneLine(name).length > MAX_DETAIL_NAME)
    return `Keep the name to ${MAX_DETAIL_NAME} characters.`;
  const taken = findDetail(others, name);
  return taken === undefined ? null : takenMessage(taken.name);
}

/** Why `value` cannot be stored, or null. */
export function valueProblem(value: string): string | null {
  return oneLine(value).length > MAX_DETAIL_VALUE
    ? `Keep the value to ${MAX_DETAIL_VALUE} characters.`
    : null;
}

export const takenMessage = (name: string): string =>
  `“${name}” is already in the list.`;
export const goneMessage = (name: string): string =>
  `“${name}” is no longer in your sheet.`;

/** The list after `change`, for a page that shows a change the sheet does not have yet; a change that names no detail leaves it alone. */
export function applyDetailChange(
  list: readonly Detail[],
  change: DetailChange,
): Detail[] {
  if (change.kind === "add") {
    return findDetail(list, change.name)
      ? [...list]
      : [...list, { name: change.name, value: change.value }];
  }
  if (change.kind === "restore") {
    const { name, value, after } = change.removed;
    if (findDetail(list, name)) return [...list];
    const above =
      after === null
        ? 0
        : list.findIndex((d) => fold(d.name) === fold(after)) + 1 ||
          list.length;
    return [...list.slice(0, above), { name, value }, ...list.slice(above)];
  }
  const target = findDetail(list, change.name);
  if (change.kind === "remove") return list.filter((d) => d !== target);
  return list.map((d) =>
    d !== target
      ? d
      : change.kind === "rename"
        ? { ...d, name: change.to }
        : { ...d, value: change.value },
  );
}
