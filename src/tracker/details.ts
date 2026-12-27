/**
 * "My details" (my-details HLD §5): names and values the user copies from the popup. The tab's
 * format, the rules of a name, the waiting changes laid over the list, and the texts. Pure.
 */
import { fold } from "./keys";
import type { Cell } from "./parse";

export const DETAILS_TITLE = "My details";
export const DETAILS_HEADER = ["Name", "Value"] as const;
export const SEED_DETAIL_NAMES = [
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
  value: string;
}

/** A removed row, for Undo. `cells` belongs to the backend that made it; everyone else passes it on. */
export interface RemovedDetail {
  name: string;
  value: string;
  /** Place in the list of details, for the overlay. */
  position: number;
  /** 0-based row in the tab, the header being 0. */
  row: number;
  /** Plain JSON. */
  cells: unknown[];
}

/** One change. It names its row; the backend finds it on a fresh read (my-details HLD §3). */
export type DetailChange =
  | { kind: "set"; name: string; field: "name" | "value"; text: string }
  | { kind: "add"; name: string; value: string }
  | { kind: "remove"; name: string; undoId: string }
  | { kind: "restore"; row: RemovedDetail };

export const NAMELESS = "Give this detail a name.";
export const UNDO_GONE = "This removal can't be undone any more.";
export const NO_TAB =
  "The My details tab is gone from your sheet, so the detail can't be put back.";
export const taken = (name: string): string =>
  `“${name}” is already in the list.`;
export const gone = (name: string): string =>
  `“${name}” is no longer in your sheet.`;
export const saved = (name: string): string => `${name} saved.`;
export const removed = (name: string): string => `${name} removed.`;
export const restored = (name: string): string => `${name} put back.`;
export const unsaved = (name: string, reason: string): string =>
  `A change to ${name} couldn't be saved: ${reason}`;
export const copied = (name: string): string => `${name} copied`;
export const notCopied = (name: string): string => `Couldn't copy ${name}`;
export const tooLong = (limit: number): string =>
  `Use up to ${limit} characters.`;

const cellText = (c: Cell | undefined): string => String(c ?? "");

/** The tab of a new tracker: the header and the predefined names without values. */
export function detailsTable(): Cell[][] {
  return [[...DETAILS_HEADER], ...SEED_DETAIL_NAMES.map((n) => [n, ""])];
}

/** The two columns, found by their header; columns A and B when either is missing. */
export function detailColumns(header: Cell[]): { name: number; value: number } {
  const name = header.findIndex((c) => fold(c) === "name");
  const value = header.findIndex((c) => fold(c) === "value");
  return name < 0 || value < 0 ? { name: 0, value: 1 } : { name, value };
}

/** True for a table without a single non-blank cell. */
export function isBlankDetails(table: Cell[][]): boolean {
  return table.every((r) => r.every((c) => cellText(c).trim() === ""));
}

/** `null` for a missing or completely blank tab; a header-only tab is an empty list. */
export function parseDetails(table: Cell[][] | undefined): Detail[] | null {
  if (table === undefined || isBlankDetails(table)) return null;
  const columns = detailColumns(table[0] ?? []);
  const seen = new Set<string>();
  const out: Detail[] = [];
  for (const row of table.slice(1)) {
    const name = cellText(row[columns.name]).trim();
    const key = fold(name);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    out.push({ name, value: cellText(row[columns.value]) });
  }
  return out;
}

/** Whether the popup shows the detail. */
export function hasValue(d: Detail): boolean {
  return d.value.trim() !== "";
}

/** What the user typed, as one trimmed line. */
export function cleanText(s: string): string {
  return s.replace(/\r\n|[\r\n\u2028\u2029]/g, " ").trim();
}

/** Why an entered name is refused; `others` are the other details' names, without the row's own. */
export function nameError(
  name: string,
  others: readonly string[],
): string | null {
  const key = fold(name);
  if (key === "") return NAMELESS;
  const other = others.find((o) => fold(o) === key);
  return other === undefined ? null : taken(other);
}

/**
 * The waiting changes laid over the list. Idempotent: the list may already show some of them.
 * `undefined` (not known) stays; `null` (no tab) becomes the predefined names with the first change.
 */
export function applyDetailChanges(
  base: Detail[] | null | undefined,
  changes: readonly DetailChange[],
): Detail[] | null | undefined {
  if (base === undefined) return undefined;
  if (base === null && changes.length === 0) return null;
  const list: Detail[] = (
    base ?? SEED_DETAIL_NAMES.map((name) => ({ name, value: "" }))
  ).map((d) => ({ ...d }));
  // Rows this pass put in: renaming one onto a name that is there means the list had both
  // changes already, so the extra row goes.
  const put = new Set<Detail>();
  const at = (name: string): number =>
    list.findIndex((d) => fold(d.name) === fold(name));
  for (const change of changes) {
    if (change.kind === "add") {
      if (at(change.name) >= 0) continue;
      const d = { name: change.name, value: change.value };
      put.add(d);
      list.push(d);
    } else if (change.kind === "restore") {
      const { name, value, position } = change.row;
      if (at(name) >= 0) continue;
      const d = { name, value };
      put.add(d);
      list.splice(Math.min(position, list.length), 0, d);
    } else {
      const i = at(change.name);
      const found = list[i];
      if (found === undefined) continue;
      if (change.kind === "remove") list.splice(i, 1);
      else if (change.field === "value") found.value = change.text;
      else {
        const other = at(change.text);
        if (other < 0 || other === i) {
          if (fold(change.text) !== "") found.name = change.text;
        } else if (put.has(found)) list.splice(i, 1);
      }
    }
  }
  return list;
}

/** What Settings and the popup show: the copy with the waiting changes; `undefined` while not known. */
export function shownDetails(s: {
  details?: Detail[] | null;
  pendingDetails?: readonly { change: DetailChange }[];
}): Detail[] | undefined {
  const list = applyDetailChanges(
    s.details,
    (s.pendingDetails ?? []).map((p) => p.change),
  );
  return list === null
    ? SEED_DETAIL_NAMES.map((name) => ({ name, value: "" }))
    : list;
}
