import { fold } from "./keys";
import type { Cell } from "./parse";

/** my-details HLD §2: the tab holding the user's details, next to the other side tabs. */
export const DETAILS_TITLE = "My details";
/** my-details HLD §2: the header row of the My details tab. */
export const DETAILS_HEADER: readonly [string, string] = ["Name", "Value"];

/** my-details PRD §3: the predefined names, in the order they are listed. */
export const PREDEFINED_DETAIL_NAMES: readonly string[] = [
  "Full name",
  "Email",
  "Phone",
  "LinkedIn",
  "GitHub",
  "Website",
];

/** my-details PRD §3: a name is up to 40 characters, a value up to 500. */
export const DETAIL_NAME_MAX = 40;
export const DETAIL_VALUE_MAX = 500;

/** A detail as the pages see it: plain text, JSON-safe. */
export interface Detail {
  name: string;
  value: string;
}

export type DetailNameProblem = "empty" | "tooLong" | "taken";

const text = (c: Cell | undefined): string => String(c ?? "").trim();

/** The predefined names with no values: what a missing or blank tab shows. */
export function predefinedDetails(): Detail[] {
  return PREDEFINED_DETAIL_NAMES.map((name) => ({ name, value: "" }));
}

/**
 * my-details PRD §4: a tab with no non-blank cell (or no rows at all) is
 * treated like a missing one. A tab with only its header row is not blank.
 */
export function isBlankDetailsTable(table: readonly Cell[][]): boolean {
  return table.every((row) => row.every((c) => text(c) === ""));
}

/**
 * my-details PRD §4: the rows that count, below the header and in sheet order,
 * with their index in `table` (header = 0). A row without a name is ignored; of
 * rows with the same name (through `fold`) the first counts. The writes locate a
 * detail's row with this, so a name is found the same way on read and on write.
 */
export function detailRows(
  table: readonly Cell[][],
): Array<Detail & { row: number }> {
  const seen = new Set<string>();
  const out: Array<Detail & { row: number }> = [];
  table.forEach((cells, row) => {
    if (row === 0) return;
    const name = text(cells[0]);
    if (name === "") return;
    const key = fold(name);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ row, name, value: text(cells[1]) });
  });
  return out;
}

/**
 * my-details PRD §4: reads the rows below the header (see `detailRows`). Values
 * are trimmed text; anything else in the tab is ignored. A blank or missing tab
 * reads as the predefined names.
 */
export function parseDetails(table: readonly Cell[][]): Detail[] {
  if (isBlankDetailsTable(table)) return predefinedDetails();
  return detailRows(table).map(({ name, value }) => ({ name, value }));
}

/**
 * "row:col" of the Name and Value cells a user typed as a number or a boolean (a
 * date or a formatted number included). Their stored value is not the text the
 * sheet shows, so the tab is read again as displayed (my-details PRD §4).
 */
export function typedDetailCells(
  table: readonly Cell[][],
): Map<string, string> {
  const found = new Map<string, string>();
  table.forEach((cells, r) => {
    if (r === 0) return;
    for (const c of [0, 1]) {
      const v = cells[c];
      if (typeof v === "number" || typeof v === "boolean")
        found.set(`${r}:${c}`, String(v));
    }
  });
  return found;
}

/** The whole tab for `details`: the header row, then one row per detail in order. */
export function detailsTable(details: readonly Detail[]): string[][] {
  return [[...DETAILS_HEADER], ...details.map((d) => [d.name, d.value])];
}

/** Trims a typed name; stored names are trimmed, internal spaces kept as typed. */
export function cleanDetailName(name: string): string {
  return name.trim();
}

/** A value is one line of trimmed text; line breaks become spaces. */
export function cleanDetailValue(value: string): string {
  return value.replace(/\s*[\r\n]+\s*/g, " ").trim();
}

/**
 * my-details PRD §3 and §6: empty, too long, or a name already used (through
 * `fold`, so case and extra spaces do not make a new name). `others` are the
 * names of the other details; null when the name is accepted.
 */
export function validateDetailName(
  name: string,
  others: readonly string[],
): DetailNameProblem | null {
  const clean = cleanDetailName(name);
  if (clean === "") return "empty";
  if ([...clean].length > DETAIL_NAME_MAX) return "tooLong";
  const key = fold(clean);
  if (others.some((o) => fold(o) === key)) return "taken";
  return null;
}

/** my-details PRD §3: a value up to 500 characters after cleaning. */
export function isValidDetailValue(value: string): boolean {
  return [...cleanDetailValue(value)].length <= DETAIL_VALUE_MAX;
}
