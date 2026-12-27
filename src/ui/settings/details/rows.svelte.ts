// my-details HLD §4.8: the section's rows, and how a new snapshot lands on them.
import type { Detail } from "@/tracker/details";
import { cleanDetailText } from "@/tracker/details";
import { fold } from "@/tracker/keys";

export type FieldName = "name" | "value";

export interface Row {
  readonly id: number;
  /** The name the row has in the sheet; null until a new row is saved. */
  saved: string | null;
  /** The value the sheet has. */
  stored: string;
  name: string;
  value: string;
  /** What the field showed before the user typed: "changed" is against this. */
  nameBase: string;
  valueBase: string;
  nameTouched: boolean;
  valueTouched: boolean;
  nameError: string | null;
  valueError: string | null;
  /** Changes of the field that are waiting or in flight. */
  sendingName: number;
  sendingValue: number;
  /** The name being sent. */
  target: string | null;
  /** Every name the row was sent with, to find it again in a snapshot. */
  aliases: string[];
}

/** `base` plus what it lacks of `from`, each after its predecessor there. */
function weave<T>(base: readonly T[], from: readonly T[]): T[] {
  const out = [...base];
  from.forEach((item, i) => {
    if (out.includes(item)) return;
    let at = i - 1;
    while (at >= 0 && !out.includes(from[at] as T)) at--;
    out.splice(at < 0 ? 0 : out.indexOf(from[at] as T) + 1, 0, item);
  });
  return out;
}

const held = (r: Row) =>
  r.nameTouched || r.valueTouched || r.sendingName > 0 || r.sendingValue > 0;
/** A row that is not in the sheet and has no add on the way. */
export const isNewRow = (r: Row) => r.saved === null && r.target === null;
export const isBlank = (r: Row) =>
  cleanDetailText(r.name) === "" && cleanDetailText(r.value) === "";

/** Counts a change of the fields in `typed` as sent (1) or answered (-1). */
export function count(row: Row, typed: readonly FieldName[], by: 1 | -1) {
  if (typed.includes("name")) row.sendingName += by;
  if (typed.includes("value")) row.sendingValue += by;
  if (row.sendingName === 0) row.target = null;
}

/** The text did not reach the sheet: it stays, and counts as changed again. */
export function keepTyped(row: Row, typed: readonly FieldName[]) {
  if (typed.includes("name")) {
    row.nameBase = row.saved ?? "";
    row.nameTouched = true;
  }
  if (typed.includes("value")) {
    row.valueBase = row.stored;
    row.valueTouched = true;
  }
}

/** The names on their way since the saved one, the newest first; the saved one last. */
const sentNames = (r: Row): string[] =>
  r.aliases
    .slice(r.saved === null ? 0 : Math.max(0, r.aliases.lastIndexOf(r.saved)))
    .reverse();

let ids = 0;

export function newRow(d: Detail | null): Row {
  const row = $state<Row>({
    id: ++ids,
    saved: d?.name ?? null,
    stored: d?.value ?? "",
    name: d?.name ?? "",
    value: d?.value ?? "",
    nameBase: d?.name ?? "",
    valueBase: d?.value ?? "",
    nameTouched: false,
    valueTouched: false,
    nameError: null,
    valueError: null,
    sendingName: 0,
    sendingValue: 0,
    target: null,
    aliases: [],
  });
  return row;
}

function refresh(row: Row, d: Detail) {
  if (row.sendingName === 0) {
    row.saved = d.name;
    if (!row.nameTouched) {
      row.name = row.nameBase = d.name;
      row.nameError = null;
    }
  }
  if (row.sendingValue === 0) {
    row.stored = d.value;
    if (!row.valueTouched) {
      row.value = row.valueBase = d.value;
      row.valueError = null;
    }
  }
}

/**
 * The rows for `details`: each keeps its object, and typed or unsent text, under
 * the name it has or was sent with. `focused` is the row in use.
 */
export function mergeRows(
  rows: readonly Row[],
  details: readonly Detail[],
  focused: Row | null,
): Row[] {
  // The row of each detail, by the detail's place.
  const found: (Row | undefined)[] = details.map(() => undefined);
  const claim = (row: Row, names: (string | null)[]) => {
    if (found.includes(row)) return;
    for (const name of names) {
      const i = details.findIndex(
        (d, k) => !found[k] && name !== null && fold(d.name) === fold(name),
      );
      if (i < 0) continue;
      found[i] = row;
      return;
    }
  };
  // The older row first: of two with one name it is the one the user works in.
  const byAge = [...rows].sort((a, b) => a.id - b.id);
  // The newest name a row was sent with comes before its old one, which a lower row may have.
  for (const r of byAge)
    if (r.target !== null) claim(r, [r.target, ...sentNames(r)]);
  for (const r of byAge) claim(r, [r.saved]);
  for (const r of byAge) claim(r, r.aliases);
  const used = (r: Row) => found.includes(r);

  const listed = details.map((d, i) => {
    const row = found[i];
    if (!row) return newRow(d);
    refresh(row, d);
    return row;
  });
  const added = rows.filter((r) => !used(r) && isNewRow(r));
  const kept = rows.filter((r) => used(r) || held(r));
  const main = kept.filter((r) => !added.includes(r));
  // A moved input would lose focus, so the order stands while one is in use.
  const ordered =
    focused && main.includes(focused)
      ? weave(main, listed)
      : weave(listed, main);
  return [...ordered, ...added];
}
