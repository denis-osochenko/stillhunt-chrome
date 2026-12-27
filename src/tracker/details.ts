/** The My details tab (my-details HLD §3): name and value pairs the user pastes often. Pure. */
import { fold } from "./keys";
import type { Cell } from "./parse";
import { isBlankTable } from "./tabs";

export const DETAILS_TITLE = "My details";
/** Rows of a new tab, without values. */
export const PREDEFINED_DETAILS = [
  "Full name",
  "Email",
  "Phone",
  "LinkedIn",
  "GitHub",
  "Website",
] as const;
export const DETAIL_NAME_MAX = 40;
export const DETAIL_VALUE_MAX = 500;

export interface Detail {
  name: string;
  value: string;
}

/** A cell of a removed row, as it was entered: a formula keeps its text. */
export type SavedCell = Cell | { formula: string };

/** What Undo needs to put a removed row back in its place. */
export interface RemovedDetail extends Detail {
  /** The detail above it; null when it was the first one. */
  after: string | null;
  /** Rows between `after` and this row: 1 = directly below. */
  gap?: number;
  /** Its 0-based sheet row. */
  rowIndex?: number;
  /** The whole row, extra columns included; absent when it was never read back from the sheet. */
  cells?: SavedCell[];
}

/** One change of the list; a detail is addressed by its name, never by its row. */
export type DetailChange =
  | { kind: "add"; name: string; value: string }
  | { kind: "rename"; name: string; to: string }
  | { kind: "setValue"; name: string; value: string }
  | {
      kind: "remove";
      name: string;
      /** Set once it was sent: the row it takes out, and how many rows had the name before. */
      tried?: { detail: RemovedDetail; rows: number };
    }
  | {
      kind: "restore";
      detail: RemovedDetail;
      /** Set once it was sent: how many rows have the name when the detail is back. */
      rows?: number;
    };

const text = (c: Cell | undefined): string => String(c ?? "").trim();
const sameName = (a: unknown, b: unknown): boolean => fold(a) === fold(b);

export const predefinedDetails = (): Detail[] =>
  PREDEFINED_DETAILS.map((name) => ({ name, value: "" }));

/** The content of a new tab. */
export const seedDetailsTable = (): Cell[][] => [
  ["Name", "Value"],
  ...PREDEFINED_DETAILS.map((name) => [name, ""]),
];

/** Where the header puts Name and Value; A and B unless it names both elsewhere. */
export function detailColumns(table: Cell[][]): {
  name: number;
  value: number;
} {
  const header = table[0] ?? [];
  const name = header.findIndex((c) => sameName(c, "Name"));
  const value = header.findIndex((c) => sameName(c, "Value"));
  return name >= 0 && value >= 0 ? { name, value } : { name: 0, value: 1 };
}

/** The rows that count, with their 0-based sheet row: a row without a name or with a repeated one is skipped. */
export function detailRows(
  table: Cell[][],
): Array<Detail & { rowIndex: number }> {
  const cols = detailColumns(table);
  const seen = new Set<string>();
  const out: Array<Detail & { rowIndex: number }> = [];
  table.forEach((row, rowIndex) => {
    const name = text(row[cols.name]);
    if (rowIndex === 0 || fold(name) === "" || seen.has(fold(name))) return;
    seen.add(fold(name));
    out.push({ name, value: text(row[cols.value]), rowIndex });
  });
  return out;
}

/** The details in sheet order; null for a missing or completely blank tab (a header-only tab is an empty list). */
export function parseDetails(table: Cell[][]): Detail[] | null {
  if (isBlankTable(table)) return null;
  return detailRows(table).map(({ name, value }) => ({ name, value }));
}

/** Text as the sheet gets it: trimmed and on one line. */
export const cleanDetailText = (s: string): string =>
  s.replace(/\s*[\r\n]+\s*/g, " ").trim();

export const alreadyListed = (name: string): string =>
  `“${name}” is already in the list.`;
export const noLongerListed = (name: string): string =>
  `“${name}” is no longer in your sheet.`;

/** What is wrong with a new name, or null. `others` are the names it may not repeat. */
export function detailNameProblem(
  name: string,
  others: readonly string[],
): string | null {
  const clean = cleanDetailText(name);
  if (fold(clean) === "") return "Give this detail a name.";
  if (clean.length > DETAIL_NAME_MAX)
    return `A name can have up to ${DETAIL_NAME_MAX} characters.`;
  const used = others.find((o) => sameName(o, clean));
  return used === undefined ? null : alreadyListed(used);
}

export const detailValueProblem = (value: string): string | null =>
  cleanDetailText(value).length > DETAIL_VALUE_MAX
    ? `A value can have up to ${DETAIL_VALUE_MAX} characters.`
    : null;

/**
 * The list with a change that is not in it yet shown on top. A change that
 * does not apply (its detail is gone, or it is already in the list) is
 * skipped, so applying one twice changes nothing.
 */
export function overlayDetail(
  list: readonly Detail[],
  change: DetailChange,
): Detail[] {
  const at = (name: string): number =>
    list.findIndex((d) => sameName(d.name, name));
  const replace = (i: number, over: Partial<Detail>): Detail[] =>
    list.map((d, j) => (j === i ? { ...d, ...over } : d));
  switch (change.kind) {
    case "add":
      return at(change.name) >= 0
        ? [...list]
        : [...list, { name: change.name, value: change.value }];
    case "rename": {
      const i = at(change.name);
      const taken = at(change.to);
      return i < 0 || (taken >= 0 && taken !== i)
        ? [...list]
        : replace(i, { name: change.to });
    }
    case "setValue":
      return replace(at(change.name), { value: change.value });
    case "remove":
      return list.filter((d) => !sameName(d.name, change.name));
    case "restore": {
      const { name, value, after } = change.detail;
      if (at(name) >= 0) return [...list];
      const above = after === null ? -1 : at(after);
      const i = after !== null && above < 0 ? list.length : above + 1;
      return [...list.slice(0, i), { name, value }, ...list.slice(i)];
    }
  }
}
