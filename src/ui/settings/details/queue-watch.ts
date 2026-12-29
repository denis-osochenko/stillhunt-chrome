/**
 * What became of the changes that waited in the worker's queue (my-details HLD §3).
 * The tracker's copy says which ones wait, which are written, and which were refused
 * while nobody waited; one that disappears without being written is not in the sheet.
 */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { DetailOp } from "@/tracker/details";

export interface LeftChange {
  id: string;
  op: DetailOp;
  /** False: refused, discarded or cancelled. */
  written: boolean;
}

export function createQueueWatch() {
  const waiting = new Map<string, LeftChange>();
  const refused = new Set<string>();

  return {
    /** Every copy passes here, also one that is shown later or not at all. */
    see(s: TrackerSnapshot): void {
      for (const { id, op, written } of s.pendingDetails ?? []) {
        const before = waiting.get(id)?.written ?? false;
        waiting.set(id, { id, op, written: before || written === true });
      }
      for (const { id } of s.failedDetails ?? []) refused.add(id);
    },
    /** The changes that are not in the queue of `s` any more, newest first; each is told once. */
    left(s: TrackerSnapshot): LeftChange[] {
      const still = new Set((s.pendingDetails ?? []).map((p) => p.id));
      const out = [...waiting.values()].filter((c) => !still.has(c.id));
      for (const { id } of out) waiting.delete(id);
      return out
        .reverse()
        .map((c) => ({ ...c, written: c.written && !refused.has(c.id) }));
    },
    clear: () => waiting.clear(),
  };
}
