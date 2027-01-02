import type {
  PendingWrite,
  TrackerSnapshot,
} from "@/service/contract/snapshot";
import { fold, jobKey } from "@/tracker/keys";
import { resolveStaleDays } from "@/tracker/settings";
import type { LocalDate, TrackerRow, TrackerSchema } from "@/tracker/types";
import { labelFacts, labelOf, toCard, type LabelFacts } from "./cards";
import { boardOrder, columnOf } from "./columns";
import { inRange, rangeOf, type DateRange } from "./dates";
import { applyPending } from "./pending";
import { queryWords, searchText } from "./search";
import { passesStatus } from "./statuses";
import type { Board, BoardView, Card, Column } from "./types";

export * from "./cards";
export * from "./columns";
export * from "./dates";
export * from "./menu";
export * from "./pending";
export * from "./reuse";
export * from "./search";
export * from "./statuses";
export { PRESETS } from "./types";
export type * from "./types";

/**
 * Search text per row object (board HLD §6). Rows are rebuilt on every new
 * snapshot and the overlay copies only the rows a pending write touches, so
 * an unchanged row object means unchanged text: the memo is keyed by object
 * identity.
 */
const texts = new WeakMap<TrackerRow, string>();

function textOf(row: TrackerRow): string {
  let t = texts.get(row);
  if (t === undefined) {
    t = searchText(row);
    texts.set(row, t);
  }
  return t;
}

/** The rows with the snapshot's pending writes, then `extra`, applied. */
function overlay(
  s: TrackerSnapshot,
  schema: TrackerSchema,
  today: LocalDate,
  extra: PendingWrite[],
) {
  return applyPending(
    s.rows,
    [...(s.pending ?? []), ...extra],
    schema.statusMode,
    today,
  );
}

function passesDate(
  v: BoardView,
  row: TrackerRow,
  card: Card,
  range: DateRange | null,
): boolean {
  const d = v.date;
  if (d.kind === "stale") return card.stale;
  if (d.kind === "any" || range === null) return true;
  return inRange(d.field === "added" ? row.addedOn : row.updatedOn, range);
}

/**
 * The board of a snapshot and the local view (board HLD §6): the pending
 * overlay (`s.pending`, then `extra`, the in-flight entries) is applied first,
 * then each row goes to its column and the filters (search AND date AND status) run on
 * the overlaid rows. The columns follow the board order, with No status first
 * when it holds any row. `total` counts before filtering, `visible` after.
 * The first row with `naming.key` goes to the top of the `naming.column` category
 * whatever the filters are, and counts there only (any-status HLD §3.6).
 */
export function buildBoard(
  s: TrackerSnapshot,
  v: BoardView,
  today: LocalDate,
  extra: PendingWrite[] = [],
  naming: { key: string; column: string } | null = null,
): Board {
  const schema = s.schema;
  if (schema === null) return { columns: [], visible: 0, total: 0 };
  const { rows, marks } = overlay(s, schema, today, extra);
  const order = boardOrder(schema);
  const staleDays = resolveStaleDays(schema).days;
  const none: Column = {
    id: "",
    name: "No status",
    color: null,
    labels: [],
    cards: [],
    total: 0,
    last: false,
    dropTarget: false,
  };
  const columns: Column[] = order.map((def, i) => ({
    id: def.name,
    name: def.name,
    color: def.color,
    labels: schema.labels
      .filter((l) => fold(l.category) === fold(def.name))
      .map((l) => l.label),
    cards: [],
    total: 0,
    last: i === order.length - 1,
    dropTarget: true,
  }));
  const byId = new Map(columns.map((c) => [c.id, c]));
  const range =
    v.date.kind === "range"
      ? rangeOf(v.date.preset, today, v.date.from, v.date.to)
      : null;

  const seen = new Map<string, number>();
  for (const row of rows) {
    const job = jobKey(row.ref.key);
    seen.set(job, (seen.get(job) ?? 0) + 1);
  }

  const target = naming === null ? undefined : byId.get(naming.column);
  const named =
    target === undefined
      ? undefined
      : rows.find((r) => r.ref.key === naming?.key);

  // Worked out once per status: a tracker has thousands of jobs and a handful of statuses.
  const places = new Map<string, Column>();
  const placeOf = (row: TrackerRow): Column => {
    const label = labelOf(row);
    let place = places.get(label);
    if (place === undefined) {
      place = byId.get(columnOf(row, schema, order)) ?? none;
      places.set(label, place);
    }
    return place;
  };
  const facts = new Map<Column, Map<string, LabelFacts>>();
  const factsOf = (row: TrackerRow, column: Column): LabelFacts => {
    const label = labelOf(row);
    let known = facts.get(column);
    if (known === undefined) facts.set(column, (known = new Map()));
    let f = known.get(label);
    if (f === undefined)
      known.set(label, (f = labelFacts(schema, column, label)));
    return f;
  };
  const words = queryWords(v.query);

  let total = 0;
  let visible = 0;
  for (const row of rows) {
    const dropped = row === named ? target : undefined;
    const column = dropped ?? placeOf(row);
    const card = toCard(
      row,
      schema,
      column,
      staleDays,
      today,
      factsOf(row, column),
    );
    card.pending = marks.get(row.ref.key) ?? null;
    if ((seen.get(jobKey(row.ref.key)) ?? 0) > 1) {
      card.duplicate = true;
      card.id = `${row.ref.key}#${row.ref.rowNumber}`;
    }
    column.total++;
    total++;
    if (dropped !== undefined) {
      card.naming = true;
      column.cards.unshift(card);
      visible++;
    } else if (
      // No search, no search text: a new snapshot would have it built anew for every job.
      (words.length === 0 || words.every((w) => textOf(row).includes(w))) &&
      passesDate(v, row, card, range) &&
      passesStatus(v.statuses, card.label)
    ) {
      column.cards.push(card);
      visible++;
    }
  }
  return {
    columns: none.total > 0 ? [none, ...columns] : columns,
    visible,
    total,
  };
}

/**
 * Where the first row with `key` sits (board HLD §6): its column's name and
 * pending mark, before any filter. Null when the snapshot has no such row.
 */
export function cardPlace(
  s: TrackerSnapshot,
  key: string,
  today: LocalDate,
  extra: PendingWrite[] = [],
): { column: string; pending: Card["pending"] } | null {
  const schema = s.schema;
  if (schema === null) return null;
  const { rows, marks } = overlay(s, schema, today, extra);
  const row = rows.find((r) => r.ref.key === key);
  if (row === undefined) return null;
  const column = columnOf(row, schema, boardOrder(schema));
  return {
    column: column === "" ? "No status" : column,
    pending: marks.get(key) ?? null,
  };
}
