import { fold } from "./keys";
import type { Cell } from "./parse";

/** The user's own name and value pairs, kept in a tab of the tracker (my-details HLD §5). */
export const DETAILS_TITLE = "My details";
export const DETAILS_HEADER = ["Name", "Value"] as const;
/** The names a new tab starts with, in order; ordinary details from then on. */
export const SEED_DETAIL_NAMES = [
  "Full name",
  "Email",
  "Phone",
  "LinkedIn",
  "GitHub",
  "Website",
] as const;
/** Limits on what the user enters, not on what is read from the sheet. */
export const DETAIL_LIMITS = { name: 40, value: 500 } as const;

export const DETAIL_TEXT = {
  noName: "Give this detail a name.",
  nameTooLong: "A name can have up to 40 characters.",
  valueTooLong: "A value can have up to 500 characters.",
  valueLines: "A value is one line.",
  taken: (name: string) => `“${name}” is already in the list.`,
  gone: (name: string) => `“${name}” is no longer in your sheet.`,
};

export interface Detail {
  /** Trimmed text of column A. */
  name: string;
  /** Trimmed text of column B; "" = not set. */
  value: string;
  /** 1-based sheet row, header = 1; a hint for Undo only, never an address. */
  row: number;
}

/** A cell of the user's own columns. */
export interface ExtraCell {
  value: Cell;
  /** The whole cell as its backend stores it (formula, format, note); that backend writes it back instead of `value`. */
  source?: Record<string, unknown>;
}

/** A row as a remove deleted it; a restore puts exactly this back. */
export interface RemovedDetail {
  name: string;
  /** As the cell held it: not trimmed, any length, line breaks kept. */
  value: string;
  /** The 1-based sheet row it had; 0 = unknown. */
  row: number;
  /** The name of the detail listed before it; null = it was the first. */
  after: string | null;
  /** Its cells from column C on. */
  extra?: ExtraCell[];
  /** Rows with the same name that stayed in the tab; absent = none. */
  others?: number;
}

export type DetailChange =
  | { kind: "rename"; name: string; to: string }
  | { kind: "setValue"; name: string; value: string }
  | { kind: "add"; name: string; value: string }
  | { kind: "remove"; name: string }
  | ({ kind: "restore" } & RemovedDetail);

/** What a change answers: after a remove, the row as deleted. */
export interface DetailResult {
  removed?: RemovedDetail;
}

const text = (c: Cell | undefined): string => String(c ?? "").trim();

export function seedDetailsTable(): string[][] {
  return [[...DETAILS_HEADER], ...SEED_DETAIL_NAMES.map((name) => [name, ""])];
}

/** A tab nobody has filled in is treated like a missing one; one with only its header is not. */
export function isBlankDetails(table: Cell[][] | undefined): boolean {
  return !table?.some((row) => row.some((c) => text(c) !== ""));
}

export function parseDetails(table: Cell[][] | undefined): Detail[] {
  const rows: Cell[][] =
    table === undefined || isBlankDetails(table) ? seedDetailsTable() : table;
  const seen = new Set<string>();
  const details: Detail[] = [];
  rows.forEach((cells, i) => {
    const name = text(cells[0]);
    const key = fold(name);
    if (i === 0 || key === "" || seen.has(key)) return;
    seen.add(key);
    details.push({ name, value: text(cells[1]), row: i + 1 });
  });
  return details;
}

/** 0-based index of the first row below the header with this name; -1 when there is none. */
export function findDetailRow(table: Cell[][], name: string): number {
  const key = fold(name);
  if (key === "") return -1;
  return table.findIndex((cells, i) => i > 0 && fold(cells[0]) === key);
}

/** The first problem of a name the user entered, or null. `others`: the names of the other details. */
export function nameProblem(
  name: string,
  others: readonly string[],
): string | null {
  const key = fold(name);
  if (key === "") return DETAIL_TEXT.noName;
  if (name.trim().length > DETAIL_LIMITS.name) return DETAIL_TEXT.nameTooLong;
  const other = others.find((o) => fold(o) === key);
  return other === undefined ? null : DETAIL_TEXT.taken(other);
}

export function valueProblem(value: string): string | null {
  if (/[\r\n]/.test(value)) return DETAIL_TEXT.valueLines;
  if (value.trim().length > DETAIL_LIMITS.value)
    return DETAIL_TEXT.valueTooLong;
  return null;
}
