/** My details: names and values the user pastes often (my-details HLD §4, §5.1). Pure. */
import { fold } from "./keys";
import type { Cell } from "./parse";

export interface Detail {
  name: string;
  value: string; // "" = not filled in
}

export const DETAILS_TITLE = "My details";
export const PREDEFINED_DETAILS = [
  "Full name",
  "Email",
  "Phone",
  "LinkedIn",
  "GitHub",
  "Website",
] as const;
/** The limits bind what is written; what the sheet holds is read in full. */
export const DETAIL_NAME_MAX = 40;
export const DETAIL_VALUE_MAX = 500;
/** Longest `RemovedDetail.data`; a row whose cells take more is put back with its name and value only. */
export const REMOVED_DATA_MAX = 200_000;

/** A detail taken out, with what puts it back in its place. */
export interface RemovedDetail {
  name: string;
  value: string;
  after: string | null; // the listed detail above it, null when it was the first
  offset: number; // sheet rows below `after` (or below the header): 1 = directly under it
  row: number; // the 0-based sheet row it was deleted from
  twins: number; // other rows with the same name, ignored ones included
  data?: string; // backend-specific cells of the whole row, opaque to everyone else
}

/** A change a page asks for. */
export type DetailEdit =
  | { kind: "set"; name: string; field: "name" | "value"; text: string }
  | { kind: "add"; name: string; value: string }
  /** `seen`: the value the user saw. `waited`: they asked for it a while ago, so only that value goes. */
  | { kind: "remove"; name: string; seen?: string; waited?: true };

/** A change the worker writes: `restore` is its Undo of a removal. */
export type DetailChange = DetailEdit | ({ kind: "restore" } & RemovedDetail);

/**
 * What a change found just before its request went out. When the answer gets lost, the next
 * try compares this with the tab and so knows whether the change was already made.
 */
export interface DetailAttempt {
  value: string; // of the row with the name; of the new row for an "add"
  removed?: RemovedDetail; // what a "remove" was about to delete; absent: no request went out, `value` is what the user saw
}

export interface DetailResult {
  details: Detail[];
}

export interface DetailsTable {
  blank: boolean; // missing, or no cell holds text
  columns: { name: number; value: number };
  rows: Array<Detail & { row: number }>; // listed details; `row` is the 0-based sheet row
  lastRow: number; // last sheet row with any text, 0 for a header-only tab
}

const NAME_HEADER = "Name";
const VALUE_HEADER = "Value";

export const detailText = (c: Cell | undefined): string =>
  String(c ?? "").trim();

/** Where names and values are, by header text; a missing header never points at a column that has another one. */
function findColumns(header: readonly Cell[]): DetailsTable["columns"] {
  const heads = header.map((c) => fold(c));
  const name = heads.indexOf(fold(NAME_HEADER));
  const value = heads.indexOf(fold(VALUE_HEADER));
  const nameAt = name >= 0 ? name : value === 0 ? 1 : 0;
  if (value >= 0) return { name: nameAt, value };
  const right = nameAt + 1;
  return {
    name: nameAt,
    value:
      (heads[right] ?? "") === ""
        ? right
        : heads.findLastIndex((h) => h !== "") + 1,
  };
}

/** The tab by the reading rules: row 1 is the header, rows without a name and repeated names are left out. */
export function readDetailsTable(table: Cell[][] | undefined): DetailsTable {
  const cells = table ?? [];
  const last = cells.findLastIndex((r) => r.some((c) => detailText(c) !== ""));
  const columns = findColumns(cells[0] ?? []);
  const rows: DetailsTable["rows"] = [];
  const seen = new Set<string>();
  for (const [row, r] of cells.entries()) {
    const name = detailText(r[columns.name]);
    const key = fold(name);
    if (row === 0 || key === "" || seen.has(key)) continue;
    seen.add(key);
    rows.push({ name, value: detailText(r[columns.value]), row });
  }
  return { blank: last < 0, columns, rows, lastRow: Math.max(0, last) };
}

const predefined = (): Detail[] =>
  PREDEFINED_DETAILS.map((name) => ({ name, value: "" }));

/** The details of the tab; a missing or blank one has the predefined names without values. */
export function parseDetails(table: Cell[][] | undefined): Detail[] {
  const t = readDetailsTable(table);
  return t.blank
    ? predefined()
    : t.rows.map(({ name, value }) => ({ name, value }));
}

/** The list with the changes that wait to be written; no list yet reads like a missing tab. */
export const listWith = (
  details: readonly Detail[] | undefined,
  waiting: readonly DetailChange[] = [],
): Detail[] =>
  waiting.reduce(applyDetailChange, [...(details ?? predefined())]);

/** The tab as a new tracker gets it. */
export function seedDetailsTable(): Cell[][] {
  return [
    [NAME_HEADER, VALUE_HEADER],
    ...predefined().map((d) => [d.name, d.value]),
  ];
}

/** The name a change gives to a row, which later changes then address. */
export function givenName(change: DetailChange): string | null {
  if (change.kind === "add" || change.kind === "restore") return change.name;
  return change.kind === "set" && change.field === "name" ? change.text : null;
}

/** The name that no row has any more once the change is made, unless another one gets it. */
export function freedName(change: DetailChange): string | null {
  if (change.kind === "remove") return change.name;
  const given = change.kind === "set" ? givenName(change) : null;
  return given !== null && fold(given) !== fold(change.name)
    ? change.name
    : null;
}

/** Why the text cannot be a name, or null. */
export function detailNameError(text: string): string | null {
  if (fold(text) === "") return "Give this detail a name.";
  return text.trim().length > DETAIL_NAME_MAX
    ? `A name can have up to ${DETAIL_NAME_MAX} characters.`
    : null;
}

/** Why the text cannot be a value, or null. */
export function detailValueError(text: string): string | null {
  return text.trim().length > DETAIL_VALUE_MAX
    ? `A value can have up to ${DETAIL_VALUE_MAX} characters.`
    : null;
}

export const duplicateDetail = (typed: string): string =>
  `“${typed.trim()}” is already in the list.`;

/** A removal is tried again, and the row is not the one the user removed. */
export const changedDetail = (name: string): string =>
  `“${name.trim()}” has another value now, so it was not removed.`;

/** `where` is what the user calls the tracker: a Google one is a sheet. */
export const missingDetail = (
  name: string,
  where: "sheet" | "file" = "sheet",
): string => `“${name.trim()}” is no longer in your ${where}.`;

/** The list with a change that is not in the sheet yet; a change that does not fit leaves it as it is (never throws). */
export function applyDetailChange(
  list: readonly Detail[],
  change: DetailChange,
): Detail[] {
  const indexOf = (name: string): number =>
    list.findIndex((d) => fold(d.name) === fold(name));
  const at = indexOf(change.name);
  switch (change.kind) {
    case "set": {
      const text = change.text.trim();
      if (change.field === "name") {
        const taken = indexOf(text);
        if (fold(text) === "" || (taken >= 0 && taken !== at)) return [...list];
      }
      return list.map((d, i) =>
        i === at ? { ...d, [change.field]: text } : d,
      );
    }
    case "add":
      return at >= 0 || fold(change.name) === ""
        ? [...list]
        : [...list, { name: change.name.trim(), value: change.value.trim() }];
    case "remove":
      return list.filter((_, i) => i !== at);
    case "restore": {
      const above = change.after === null ? -1 : indexOf(change.after);
      const place =
        change.after !== null && above < 0 ? list.length : above + 1;
      const next = list.toSpliced(place, 0, {
        name: change.name,
        value: change.value,
      });
      // As the sheet is read: the first of two equal names counts.
      return next.filter(
        (d, i) => next.findIndex((x) => fold(x.name) === fold(d.name)) === i,
      );
    }
  }
}

/** A listed detail as a removal would find it, as far as the list tells. */
export function removedAt(
  list: readonly Detail[],
  name: string,
): RemovedDetail {
  const at = list.findIndex((d) => fold(d.name) === fold(name));
  return {
    ...(list[at] ?? { name, value: "" }),
    after: list[at - 1]?.name ?? null,
    offset: 1,
    row: Math.max(at, 0) + 1,
    twins: 0,
  };
}
