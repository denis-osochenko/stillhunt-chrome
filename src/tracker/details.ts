/** The My details tab (my-details HLD §2): name and value pairs the user pastes into application forms. Pure. */
import { fold } from "./keys";
import type { Cell } from "./parse";

export const DETAILS_TITLE = "My details";
export const DETAILS_HEADER = ["Name", "Value"] as const;
/** Column of the name and of the value in the tab, 0-based. */
export const DETAIL_NAME_COLUMN = 0;
export const DETAIL_VALUE_COLUMN = 1;
/** The names a new tab starts with, in order, without values. */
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

/** A detail and its row in the tab, 0-based with the header at row 0. */
export interface DetailRow extends Detail {
  row: number;
}

/** A removed row, as Undo needs it: where it was and every cell it held. */
export interface RemovedDetail {
  row: number;
  cells: Cell[];
}

/** One change of the list, as Settings asks for it (my-details HLD §4). */
export type DetailChange =
  | { kind: "rename"; name: string; to: string }
  | { kind: "value"; name: string; value: string }
  | { kind: "add"; name: string; value: string }
  | { kind: "remove"; name: string }
  | ({ kind: "restore" } & RemovedDetail);

export const DETAIL_NAME_REQUIRED = "Give this detail a name.";
export const detailTaken = (name: string): string =>
  `“${name}” is already in the list.`;
export const detailGone = (name: string): string =>
  `“${name}” is no longer in your sheet.`;

const text = (c: Cell | undefined): string => String(c ?? "").trim();

/** A name or value as it is stored: one line, trimmed. */
export const cleanDetailText = (s: string): string =>
  s.replace(/[\r\n]+/g, " ").trim();

/** Two names are one name when they differ only in case or extra spaces. */
export const sameDetailName = (a: string, b: string): boolean =>
  fold(a) === fold(b);

/** A missing tab and a completely blank one are the same: no details were ever saved. */
export const isBlankDetails = (table: Cell[][] | undefined): boolean =>
  (table ?? []).every((r) => r.every((c) => text(c) === ""));

/** The tab a tracker starts with: the header and the predefined names. */
export const seedDetailsTable = (): string[][] => [
  [...DETAILS_HEADER],
  ...PREDEFINED_DETAILS.map((name) => [name, ""]),
];

/** The rows that count, in tab order: row 1 is the header, a row without a name is ignored, a repeated name counts once. */
export function parseDetailRows(table: Cell[][]): DetailRow[] {
  const seen = new Set<string>();
  const out: DetailRow[] = [];
  table.forEach((r, row) => {
    if (row === 0) return;
    const name = text(r[DETAIL_NAME_COLUMN]);
    if (name === "" || seen.has(fold(name))) return;
    seen.add(fold(name));
    out.push({ name, value: text(r[DETAIL_VALUE_COLUMN]), row });
  });
  return out;
}

/** The details of a tab; a missing or blank one reads as the predefined names without values. */
export function resolveDetails(table: Cell[][] | undefined): Detail[] {
  const source = isBlankDetails(table) ? seedDetailsTable() : (table ?? []);
  return parseDetailRows(source).map(({ name, value }) => ({ name, value }));
}

/** What the pages show for a stored list; a copy stored before the list existed reads as the predefined names. */
export const detailsOrDefault = (details: Detail[] | undefined): Detail[] =>
  details ?? resolveDetails(undefined);

/** The details the popup offers: those with a value. */
export const filledDetails = (details: readonly Detail[]): Detail[] =>
  details.filter((d) => d.value !== "");

/** Why `name` cannot be a detail's name among `others`, or null. */
export function detailNameError(
  name: string,
  others: readonly string[],
): string | null {
  const clean = cleanDetailText(name);
  if (clean === "") return DETAIL_NAME_REQUIRED;
  if (clean.length > DETAIL_NAME_MAX)
    return `A name can be up to ${DETAIL_NAME_MAX} characters.`;
  if (others.some((o) => sameDetailName(o, clean))) return detailTaken(clean);
  return null;
}
