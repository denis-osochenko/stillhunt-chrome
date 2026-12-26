/** The My details tab: name and value pairs, one row each (my-details HLD §3). */
import { fold } from "./keys";
import type { Cell } from "./parse";
import type { Detail } from "./types";

export const DETAILS_TITLE = "My details";
export const DETAIL_NAME_MAX = 40;
export const DETAIL_VALUE_MAX = 500;

/** What a new tab starts with, and what Settings shows while there is no tab. */
export const PREDEFINED_DETAILS: readonly Detail[] = [
  "Full name",
  "Email",
  "Phone",
  "LinkedIn",
  "GitHub",
  "Website",
].map((name) => ({ name, value: "" }));

/** One change made in Settings; an existing row is addressed by the name it has. */
export type DetailChange =
  | { kind: "add"; name: string; value: string }
  | { kind: "rename"; name: string; to: string }
  | { kind: "setValue"; name: string; value: string }
  | { kind: "remove"; name: string }
  | { kind: "restore"; removed: RemovedDetail };

/** A removed row, as much as Undo needs to put it back. Plain JSON: it crosses RPC. */
export interface RemovedDetail extends Detail {
  /** 0-based table row it had (the header is row 0). */
  index: number;
  /** The named row above it, to find the place again when rows moved; null for the first. */
  previous: { name: string; index: number } | null;
  /** Rows with the same name left in the tab (repeats the first one hid). */
  others: number;
  /** The row's cells, for the user's own columns. */
  cells: Cell[];
  /** Formula text of those cells that hold one, by 0-based column. */
  formulas?: Record<string, string>;
}

/** A row that has a name; repeats included, in table order. */
export interface DetailRow extends Detail {
  index: number;
}

const text = (c: Cell | undefined): string => String(c ?? "").trim();

/** Two spellings of one name: case and extra spaces do not count. */
export const sameDetail = (a: string, b: string): boolean =>
  fold(a) === fold(b);

export const findDetail = <T extends Detail>(
  details: readonly T[],
  name: string,
): T | undefined => details.find((d) => sameDetail(d.name, name));

/** Trimmed, line breaks turned into spaces: what the extension writes. */
export const oneLine = (s: string): string =>
  s.replace(/\s*[\r\n]+\s*/g, " ").trim();

/** The two columns, found by their headers; A and B when the header row does not name both. */
export function detailColumns(header: readonly Cell[] | undefined): {
  name: number;
  value: number;
} {
  const heads = (header ?? []).map(fold);
  const name = heads.indexOf("name");
  const value = heads.indexOf("value");
  return name >= 0 && value >= 0 ? { name, value } : { name: 0, value: 1 };
}

/** Every row with a name, repeats included. */
export function detailRows(table: readonly Cell[][]): DetailRow[] {
  const cols = detailColumns(table[0]);
  return table.flatMap((row, index) =>
    index === 0 || fold(row[cols.name]) === ""
      ? []
      : [{ index, name: text(row[cols.name]), value: text(row[cols.value]) }],
  );
}

/**
 * The details in row order, the first of a repeated name only; null for a
 * blank or missing tab. A tab with only its header row gives an empty list.
 */
export function parseDetails(table: readonly Cell[][]): Detail[] | null {
  if (table.every((row) => row.every((c) => text(c) === ""))) return null;
  const seen = new Set<string>();
  const out: Detail[] = [];
  for (const { name, value } of detailRows(table)) {
    if (seen.has(fold(name))) continue;
    seen.add(fold(name));
    out.push({ name, value });
  }
  return out;
}

export function detailsTable(details: readonly Detail[]): string[][] {
  return [["Name", "Value"], ...details.map((d) => [d.name, d.value])];
}

export const NAME_MISSING = "Give this detail a name.";
export const nameTaken = (name: string): string =>
  `“${name}” is already in the list.`;
export const nameGone = (name: string): string =>
  `“${name}” is no longer in your sheet.`;

/** Why the name cannot be used, or null. `others`: the details it must differ from. */
export function detailNameError(
  name: string,
  others: readonly Detail[],
): string | null {
  if (fold(name) === "") return NAME_MISSING;
  if (oneLine(name).length > DETAIL_NAME_MAX)
    return `Keep the name to ${DETAIL_NAME_MAX} characters.`;
  const taken = findDetail(others, name);
  return taken === undefined ? null : nameTaken(taken.name);
}

/** Why the value cannot be stored, or null. */
export const detailValueError = (value: string): string | null =>
  oneLine(value).length > DETAIL_VALUE_MAX
    ? `Keep the value to ${DETAIL_VALUE_MAX} characters.`
    : null;
