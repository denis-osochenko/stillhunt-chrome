/** How the last changes that give a detail its name ended (my-details HLD §6.3). */
import type { TrackerErrorInfo } from "@/errors";
import { givenName } from "@/tracker/details";
import type { EndedName, TrackerSnapshot } from "../contract/snapshot";
import type { QueueEntry } from "./queue";

const KEPT = 20;

/** The record is kept in the snapshot, so it is stored in the same step as the list a change led to. */
export class EndedNames {
  /** Newest first; not all of them are stored yet. */
  private recent: Array<EndedName & { target: string | undefined }> = [];

  /** Without an error the entry was written. Other entries than name changes are left out. */
  add({ id, op, target }: QueueEntry, error?: TrackerErrorInfo): void {
    if (op.type !== "changeDetail" || givenName(op.change) === null) return;
    const now = { id, target, ...(error ? { error } : {}) };
    this.recent = [now, ...this.recent.filter((e) => e.id !== id)].slice(
      0,
      KEPT,
    );
  }

  /** The record for `next`, the snapshot of the tracker `current`; `stored` has what earlier workers recorded. */
  publish(
    stored: TrackerSnapshot | null,
    next: TrackerSnapshot,
    current: string | undefined,
  ): EndedName[] {
    const before =
      stored !== null &&
      stored.backend === next.backend &&
      stored.source?.id === next.source?.id
        ? (stored.endedNames ?? [])
        : [];
    const mine = this.recent
      .filter((e) => e.target === current)
      .map(({ id, error }) => ({ id, ...(error ? { error } : {}) }));
    const ids = new Set(mine.map((e) => e.id));
    return [...mine, ...before.filter((e) => !ids.has(e.id))].slice(0, KEPT);
  }
}
