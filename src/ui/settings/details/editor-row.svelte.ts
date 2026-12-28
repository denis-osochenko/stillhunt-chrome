// my-details HLD §9.1: one row of the editor, with what it needs to follow a detail through loads.
import {
  nameProblem,
  valueProblem,
  type Detail,
  type RemovedDetail,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";

export type Field = "name" | "value";
export type Texts = Record<Field, string>;

export interface EditorRow {
  /** Key of the #each; never the name. */
  readonly id: number;
  /** What the sheet holds, or will hold once waiting changes are written; null: a new row not written yet. */
  readonly saved: { name: string; value: string } | null;
  /** The text in the two fields. */
  readonly name: string;
  readonly value: string;
  /** Shown under the row; "" = none. */
  readonly error: string;
  /** Nothing of this row was sent or is about to be: removing it offers no Undo. */
  readonly local: boolean;
}

/** Compared as a one-line field shows them: without line breaks or outer spaces. */
const oneLine = (s: string): string => s.replace(/[\r\n]/g, "").trim();
export const same = (a: string, b: string): boolean =>
  oneLine(a) === oneLine(b);

export class Row implements EditorRow {
  saved = $state.raw<Texts | null>(null);
  name = $state("");
  value = $state("");
  /** Per field: saving one field leaves the other's error in place. */
  errors = $state<Texts>({ name: "", value: "" });
  /** Folded names the sheet may list this row under: those it had, and those sent for it. */
  names: string[] = [];
  /** The latest commit of each field that is not finished. */
  asked: {
    [F in Field]?: { text: string; finished: Promise<void> } | undefined;
  } = {};
  /** Unfinished commits that may write this new row. */
  adds = 0;
  /** Changes of this row asked for and not finished, and the end of the last one. */
  open = 0;
  last: Promise<void> = Promise.resolve();
  /** Put in the sheet since the last rebuild: the next load can be older than that. */
  fresh = false;

  constructor(readonly id: number) {}

  get error(): string {
    return this.errors.name || this.errors.value;
  }
  get local(): boolean {
    return this.saved === null && this.adds === 0;
  }
  /** A field holds text that is not saved. */
  get typed(): boolean {
    return (
      !same(this.name, this.saved?.name ?? "") ||
      !same(this.value, this.saved?.value ?? "")
    );
  }
  /** Shows a text read from the sheet, unless the field holds typed text. */
  show(field: Field, next: string) {
    if (
      same(this[field], this.saved?.[field] ?? "") &&
      !same(this[field], next)
    )
      this[field] = next;
    if (same(this[field], next)) this.errors[field] = "";
  }
  take(texts: Texts) {
    this.show("name", texts.name);
    this.show("value", texts.value);
    this.saved = texts;
    this.mayBe(texts.name);
  }
  mayBe(name: string) {
    if (!this.names.includes(fold(name))) this.names.push(fold(name));
  }
}

/** The Undo record of one Remove (my-details HLD §9.3). */
export interface Removal {
  row: Row;
  /** Ids of the rows that were above it. */
  above: number[];
  /** The last change that had been asked for when the offer was made; a later one ends it. */
  order: number;
  /** "asked": no answer yet. "unsent": the row had never been written. "back": the removal failed and the row is listed again. */
  state: "asked" | "unsent" | "back" | "confirmed" | "waiting";
  detail: RemovedDetail;
  /** The queue entry of a waiting removal. */
  entry?: string;
  undoing?: Promise<void>;
}

/** Puts the problem of a committed text under the row; true when there is one. */
export function refused(
  rows: readonly Row[],
  row: Row,
  field: Field,
  text: string,
): boolean {
  const others = rows
    .filter((r) => r !== row)
    .flatMap((r) => [r.saved?.name ?? "", r.name.trim()])
    .filter((n) => n !== "");
  const problem =
    field === "name" ? nameProblem(text, others) : valueProblem(text);
  if (problem !== null && row[field].trim() === text)
    row.errors[field] = problem;
  return problem !== null;
}

/** A row whose unfinished change may still free or take `name`. */
export const inUse = (rows: readonly Row[], name: string): Row | undefined =>
  rows.find(
    (r) =>
      r.open > 0 &&
      [r.saved?.name, r.name].some((n) => n && fold(n) === fold(name)),
  );

export const listed = (rows: readonly Row[], name: string): Row | undefined =>
  rows.find((r) => r.saved !== null && fold(r.saved.name) === fold(name));

/** The rows for a loaded list: a detail keeps its row; rows not written yet stay at the end, as does, for one load, typed text in a row just written. */
export function mergeRows(
  rows: readonly Row[],
  details: readonly Detail[],
  create: () => Row,
): Row[] {
  let left = [...rows];
  const claim = (row: Row | undefined) => {
    if (row) left = left.filter((r) => r !== row);
    return row;
  };
  const known = details.map((d) => claim(listed(left, d.name)));
  const next = details.map(({ name, value }, i) => {
    // Else by a name it had or was sent: the load is older than a rename, or the answer was lost.
    const row =
      known[i] ??
      claim(left.find((r) => r.names.includes(fold(name)))) ??
      create();
    row.take({ name, value });
    return row;
  });
  const stay = left.filter((r) => r.saved === null || (r.fresh && r.typed));
  const merged = [...next, ...stay];
  for (const row of merged) row.fresh = false;
  return merged;
}
