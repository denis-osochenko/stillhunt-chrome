// my-details HLD §7: the pure parts of the section: which copy of the tracker
// counts, the waiting changes shown on top of it, the ids of the rows and the rows.
import type {
  PendingDetail,
  TrackerSnapshot,
} from "@/service/contract/snapshot";
import {
  applyDetailChange,
  detailName,
  findDetail,
  type Detail,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import { fold } from "@/tracker/keys";

export type Field = "name" | "value";

export interface Row {
  id: number;
  /** null for a new row, until its add is answered. */
  saved: Detail | null;
  name: string;
  value: string;
  error: { field: Field; text: string } | null;
}

/** A copy the section read itself, and the page's copy at that moment. */
export interface OwnCopy {
  copy: TrackerSnapshot;
  seen: TrackerSnapshot;
}

/** The newer of the page's copy and the one the section read itself; on a tie the one that came last. */
export function pickBase(
  prop: TrackerSnapshot,
  own: OwnCopy | null,
): TrackerSnapshot {
  if (own === null || own.copy.source?.id !== prop.source?.id) return prop;
  const [a, b] = [own.copy.loadedAt ?? 0, prop.loadedAt ?? 0];
  return a > b || (a === b && own.seen === prop) ? own.copy : prop;
}

/** The waiting changes of My details in a copy of the tracker, in order. */
export const waitingDetails = (s: TrackerSnapshot): PendingDetail[] =>
  (s.pending ?? []).filter((p) => p.type === "changeDetails");

/** The details of a copy with its waiting changes applied. */
export const currentDetails = (s: TrackerSnapshot): Detail[] =>
  waitingDetails(s).reduce(
    (list, p) => applyDetailChange(list, p.change),
    [...(s.details ?? [])],
  );

/** Whether a list shows the result of `change`. */
export function shows(list: readonly Detail[], change: DetailChange): boolean {
  switch (change.kind) {
    case "remove":
      return findDetail(list, change.name) === undefined;
    case "rename":
      return findDetail(list, change.to) !== undefined;
    case "setValue":
      return findDetail(list, change.name)?.value === change.value;
    default:
      return findDetail(list, detailName(change)) !== undefined;
  }
}

export interface Entry {
  id: number;
  detail: Detail;
}

/** Row ids that survive a rename: kept by folded name. */
export function createRowIds() {
  const byName = new Map<string, number>();
  const latest = new Map<number, string>();
  let last = 0;
  const next = (): number => ++last;
  /** Puts `name` on `id`; the returned call takes that back, for a write that failed. */
  function register(name: string, id: number): () => void {
    const key = fold(name);
    const holder = byName.get(key);
    const before = latest.get(id);
    byName.set(key, id);
    latest.set(id, key);
    return () => {
      if (holder === undefined) byName.delete(key);
      else byName.set(key, holder);
      if (before === undefined) latest.delete(id);
      else latest.set(id, before);
    };
  }
  function assign(details: readonly Detail[]): Entry[] {
    const used = new Set<number>();
    const ids = new Map<Detail, number>();
    const claim = (detail: Detail, id: number) => {
      ids.set(detail, id);
      used.add(id);
    };
    // First the entries under the latest name of their id, then the older names.
    for (const detail of details) {
      const id = byName.get(fold(detail.name));
      if (id !== undefined && latest.get(id) === fold(detail.name))
        claim(detail, id);
    }
    return details.map((detail) => {
      let id = ids.get(detail);
      if (id === undefined) {
        const kept = byName.get(fold(detail.name));
        if (kept !== undefined && !used.has(kept)) id = kept;
        else register(detail.name, (id = next()));
        claim(detail, id);
      }
      return { id, detail };
    });
  }
  return { next, register, assign };
}

export type Typed = Partial<Record<Field, string | undefined>>;

export function buildRows(s: {
  entries: readonly Entry[];
  drafts: readonly number[];
  adding: ReadonlySet<number>;
  hidden: ReadonlySet<number>;
  typed: ReadonlyMap<number, Typed>;
  errors: ReadonlyMap<number, Row["error"]>;
}): Row[] {
  const row = (id: number, saved: Detail | null): Row => ({
    id,
    saved,
    name: s.typed.get(id)?.name ?? saved?.name ?? "",
    value: s.typed.get(id)?.value ?? saved?.value ?? "",
    error: s.errors.get(id) ?? null,
  });
  const listed = new Set(s.entries.map((e) => e.id));
  return [
    ...s.entries.map((e) =>
      row(e.id, s.adding.has(e.id) ? null : { ...e.detail }),
    ),
    ...s.drafts.filter((id) => !listed.has(id)).map((id) => row(id, null)),
  ].filter((r) => !s.hidden.has(r.id));
}

/** What Undo needs for a removal the sheet has not answered with its own record. */
export function removedFrom(
  list: readonly Detail[],
  detail: Detail,
): RemovedDetail {
  const at = list.findIndex((d) => fold(d.name) === fold(detail.name));
  return {
    name: detail.name,
    value: detail.value,
    after: list[at - 1]?.name ?? null,
    gap: 1,
    cells: [],
  };
}
