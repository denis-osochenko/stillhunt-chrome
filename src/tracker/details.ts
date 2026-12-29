/** My details (my-details HLD §4): the user's own name and value pairs, kept in a tab of the tracker. Pure. */
import { fold } from "./keys";
import type { Cell } from "./parse";

export interface Detail {
  name: string;
  value: string;
}

export const DETAILS_TITLE = "My details";
export const DETAILS_HEADER = ["Name", "Value"] as const;
export const DETAIL_NAME_MAX = 40;
export const DETAIL_VALUE_MAX = 500;

/** The predefined details, in order; they start without a value. */
export const SEED_DETAILS: readonly Detail[] = [
  "Full name",
  "Email",
  "Phone",
  "LinkedIn",
  "GitHub",
  "Website",
].map((name) => ({ name, value: "" }));

/** The tab as a new tracker gets it. */
export const detailsTable = (): string[][] => [
  [...DETAILS_HEADER],
  ...SEED_DETAILS.map((d) => [d.name, d.value]),
];

/** One row of the tab removed in Settings: what Undo needs to put it back in its place. Survives a JSON round trip. */
export interface RemovedDetail extends Detail {
  /** The detail above it, or null when it was the first one. */
  after: string | null;
  /** How many rows below that detail (or the header) it stood. */
  offset: number;
  /** Rows with this name before the removal: the row itself and ignored repeats. */
  twins: number;
  /** Where it stood, 0-based with the header at row 0. */
  rowIndex: number;
  /** The whole row as text. */
  cells: string[];
  /** The backend's own copy of the row's cells (formulas, notes, formats); absent when it has none. */
  data?: object[];
}

/** One change to the details. Each names the detail it changes, and is safe to repeat (my-details HLD §3). */
export type DetailOp =
  | { type: "setDetail"; name: string; value: string }
  /** `value` is the value last seen: it recognises a rename that already happened. */
  | { type: "renameDetail"; name: string; to: string; value: string }
  | { type: "addDetail"; name: string; value: string }
  /** `id` names this removal, for its Undo. */
  | { type: "removeDetail"; name: string; id: string }
  | { type: "restoreDetail"; row: RemovedDetail };

/** The changes a page can ask for; a restore is made by the worker from the row it kept. */
export type DetailChange = Exclude<DetailOp, { type: "restoreDetail" }>;

export const sameDetail = (a: string, b: string): boolean =>
  fold(a) === fold(b);

export const findDetail = (
  list: readonly Detail[],
  name: string,
): Detail | undefined => list.find((d) => sameDetail(d.name, name));

/** Messages of PRD §6, word for word. */
export const goneMessage = (name: string): string =>
  `“${name}” is no longer in your sheet.`;
export const takenMessage = (name: string): string =>
  `“${name}” is already in the list.`;
export const NAME_REQUIRED = "Give this detail a name.";

const text = (c: Cell | undefined): string => String(c ?? "").trim();

export interface DetailRow extends Detail {
  /** 0-based row of the tab, the header at 0. */
  index: number;
}

export interface DetailTab {
  nameCol: number;
  valueCol: number;
  /** The rows that count: with a name that no earlier row has. */
  rows: DetailRow[];
}

/** Finds the columns by header text, else A and B, and the rows that count (my-details HLD §4). */
export function readDetailTab(table: Cell[][]): DetailTab {
  const header = (table[0] ?? []).map(fold);
  let nameCol = header.indexOf(fold(DETAILS_HEADER[0]));
  let valueCol = header.indexOf(fold(DETAILS_HEADER[1]));
  if (nameCol < 0) nameCol = valueCol === 0 ? 1 : 0;
  if (valueCol < 0) valueCol = nameCol === 1 ? 2 : 1;
  const seen = new Set<string>();
  const rows: DetailRow[] = [];
  table.forEach((r, index) => {
    const name = text(r[nameCol]);
    const key = fold(name);
    if (index === 0 || key === "" || seen.has(key)) return;
    seen.add(key);
    rows.push({ index, name, value: text(r[valueCol]) });
  });
  return { nameCol, valueCol, rows };
}

export const isBlankTab = (table: Cell[][]): boolean =>
  table.every((r) => r.every((c) => text(c) === ""));

/** The details of the tab; null when the tab is missing or completely blank. A header alone is an empty list. */
export function parseDetails(table: Cell[][] | undefined): Detail[] | null {
  if (table === undefined || isBlankTab(table)) return null;
  return readDetailTab(table).rows.map(({ name, value }) => ({ name, value }));
}

/** The list with `op` applied, for showing a change before the sheet is read again. Applying it twice changes nothing more. */
export function applyDetailOp(list: readonly Detail[], op: DetailOp): Detail[] {
  const is = (name: string) => (d: Detail) => sameDetail(d.name, name);
  switch (op.type) {
    case "setDetail":
      return list.map((d) =>
        is(op.name)(d) ? { name: d.name, value: op.value } : d,
      );
    case "renameDetail": {
      const taken = !sameDetail(op.name, op.to) && list.some(is(op.to));
      return list.map((d) =>
        is(op.name)(d) && !taken ? { name: op.to, value: d.value } : d,
      );
    }
    case "addDetail":
      return list.some(is(op.name))
        ? [...list]
        : [...list, { name: op.name, value: op.value }];
    case "removeDetail":
      return list.filter((d) => !is(op.name)(d));
    case "restoreDetail": {
      const { name, value, after, rowIndex } = op.row;
      if (list.some(is(name))) return [...list];
      const above = after === null ? -1 : list.findIndex(is(after));
      const at = after !== null && above < 0 ? rowIndex - 1 : above + 1;
      return [...list.slice(0, at), { name, value }, ...list.slice(at)];
    }
  }
}
