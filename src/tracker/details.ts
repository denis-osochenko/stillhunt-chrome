/** The My details tab (my-details HLD §3): name and value pairs the user copies from the popup. Pure. */
import { fold } from "./keys";
import type { Cell } from "./parse";

export const DETAILS_TITLE = "My details";

export interface Detail {
  name: string;
  /** Exactly what the sheet shows; "" when nothing is filled in. */
  value: string;
}

/** What the pages ask for. A change names its detail, never a position (D1). */
export type DetailChange =
  | { type: "editDetail"; name: string; field: "name" | "value"; text: string }
  | { type: "addDetail"; name: string; value: string }
  /** `token` is made by the page; Undo sends it back. */
  | { type: "removeDetail"; name: string; token: string };

/** A waiting change as the pages see it. */
export type ShownDetailChange =
  | DetailChange
  | {
      type: "restoreDetail";
      name: string;
      value: string;
      /** The detail it stood under; null at the top. */
      after: string | null;
    };

/** Names a new tab starts with, in order (PRD §3). */
export const PREDEFINED_DETAILS: readonly string[] = [
  "Full name",
  "Email",
  "Phone",
  "LinkedIn",
  "GitHub",
  "Website",
];

export const DETAIL_LIMITS = { name: 40, value: 500 } as const;

export const NAME_MISSING = "Give this detail a name.";
export const NAME_TOO_LONG = `Use ${DETAIL_LIMITS.name} characters or fewer.`;
export const VALUE_TOO_LONG = `Use ${DETAIL_LIMITS.value} characters or fewer.`;
export const nameTaken = (name: string): string =>
  `“${name}” is already in the list.`;
export const nameGone = (name: string): string =>
  `“${name}” is no longer in your sheet.`;

/** Text on one line: a line break (only possible in the sheet or a paste) becomes a space. */
export const oneLine = (text: string): string =>
  text.replace(/\s*[\r\n\u2028\u2029]+\s*/g, " ");

/** A typed name or value as it is stored: one line, trimmed. */
export const cleanDetail = (text: string): string => oneLine(text).trim();

export const seedDetailsTable = (): string[][] => [
  ["Name", "Value"],
  ...PREDEFINED_DETAILS.map((name) => [name, ""]),
];

const shown = (c: Cell | undefined): string => String(c ?? "");

/** Where Name and Value are: by header, else the first two columns (D4). */
export function detailColumns(table: Cell[][]): {
  name: number;
  value: number;
} {
  const header = (table[0] ?? []).map(fold);
  const name = header.indexOf("name");
  const value = header.indexOf("value");
  if (name >= 0) return { name, value: value >= 0 ? value : name + 1 };
  if (value >= 0) return { name: value > 0 ? value - 1 : 1, value };
  return { name: 0, value: 1 };
}

/** A row that has a name, 0-based with the header at row 0. */
export interface DetailRow extends Detail {
  row: number;
}

/** Every row with a name, in sheet order, repeated names included. */
export function namedRows(table: Cell[][]): DetailRow[] {
  const at = detailColumns(table);
  return table.flatMap((cells, row) => {
    const name = shown(cells[at.name]).trim();
    if (row === 0 || fold(name) === "") return [];
    const value = shown(cells[at.value]);
    return [{ row, name, value: value.trim() === "" ? "" : value }];
  });
}

/** The rows that count: the first one of each name (PRD §4). */
export function countedRows(table: Cell[][]): DetailRow[] {
  const seen = new Set<string>();
  return namedRows(table).filter((r) => {
    const key = fold(r.name);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export const isBlankDetails = (table: Cell[][]): boolean =>
  table.every((r) => r.every((c) => shown(c).trim() === ""));

/** The details of a tab; a missing or blank one reads as the predefined names (PRD §4). */
export function parseDetails(table: Cell[][] | undefined): Detail[] {
  const t =
    table === undefined || isBlankDetails(table) ? seedDetailsTable() : table;
  return countedRows(t).map(({ name, value }) => ({ name, value }));
}

export const sameName = (a: string, b: string): boolean => fold(a) === fold(b);

/**
 * The details with waiting changes applied in order. A change that cannot apply
 * (its detail is gone, the name is taken) is skipped, so a list that already
 * holds a change comes back unchanged.
 */
export function applyDetailChanges(
  details: readonly Detail[],
  changes: readonly ShownDetailChange[],
): Detail[] {
  const out = details.map((d) => ({ ...d }));
  const find = (name: string): number =>
    out.findIndex((d) => sameName(d.name, name));
  for (const c of changes) {
    const at = find(c.name);
    if (c.type === "editDetail") {
      const d = out[at];
      if (d === undefined) continue;
      const taken = c.field === "name" ? find(c.text) : -1;
      if (taken < 0 || taken === at) d[c.field] = c.text;
    } else if (c.type === "removeDetail") {
      if (at >= 0) out.splice(at, 1);
    } else if (at < 0) {
      const above =
        c.type === "restoreDetail" && c.after !== null ? find(c.after) : -1;
      const place =
        above >= 0
          ? above + 1
          : c.type === "restoreDetail" && c.after === null
            ? 0
            : out.length;
      out.splice(place, 0, { name: c.name, value: c.value });
    }
  }
  return out;
}
