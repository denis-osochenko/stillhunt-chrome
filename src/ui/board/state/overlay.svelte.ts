/** board HLD §4, §8.1: writes the board shows before the stored snapshot has them, and those Undo cancelled. */
import type {
  PendingWrite,
  TrackerSnapshot,
} from "@/service/contract/snapshot";
import type { LocalDate, TrackerRow } from "@/tracker/types";
import { applyPending } from "../model";
import type { OverlayWrite } from "../model/pending";
import type { Tracked } from "./edits";

export function createOverlay(
  snapshot: () => TrackerSnapshot | null,
  today: () => LocalDate,
) {
  let seq = 0;
  let inFlight = $state.raw<Tracked[]>([]);
  /** Queue entries cancelled by Undo, hidden until a snapshot without them arrives. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced, never mutated
  let cancelled = $state.raw<ReadonlySet<string>>(new Set());

  /** The snapshot as the board sees it: queue entries minus the cancelled ones. */
  function effective(s: TrackerSnapshot): TrackerSnapshot {
    return cancelled.size === 0
      ? s
      : {
          ...s,
          pending: (s.pending ?? []).filter((p) => !cancelled.has(p.id)),
        };
  }

  return {
    nextId: () => `inflight:${++seq}`,
    /** The entry the board shows between the click and the stored snapshot. */
    track(write: OverlayWrite): Tracked {
      const e = { write, settled: false };
      inFlight = [...inFlight, e];
      return e;
    },
    untrack(e: Tracked) {
      inFlight = inFlight.filter((x) => x !== e);
    },
    /** The snapshot takes over from settled entries. */
    dropSettled() {
      if (inFlight.some((e) => e.settled))
        inFlight = inFlight.filter((e) => !e.settled);
    },
    cancel(id: string) {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced, never mutated
      cancelled = new Set([...cancelled, id]);
    },
    /** Forgets cancelled entries the snapshot no longer holds. */
    prune(s: TrackerSnapshot) {
      if (cancelled.size === 0) return;
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local lookup
      const ids = new Set((s.pending ?? []).map((p) => p.id));
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced, never mutated
      cancelled = new Set([...cancelled].filter((id) => ids.has(id)));
    },
    effective,
    get writes(): PendingWrite[] {
      return inFlight.map((e) => e.write);
    },
    /** The rows with every waiting write applied: refs and `expected` are always taken from these (board HLD §8.1). */
    rows(): TrackerRow[] {
      const s = snapshot();
      if (s === null || s.schema === null) return [];
      return applyPending(
        s.rows,
        [...(effective(s).pending ?? []), ...inFlight.map((e) => e.write)],
        s.schema.statusMode,
        today(),
      ).rows;
    },
  };
}
