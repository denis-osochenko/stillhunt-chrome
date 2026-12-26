/** Changes answered `queued`, followed until the snapshot tells how each ended. */
import type { TrackerErrorInfo } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { DetailChange } from "@/tracker/details";

interface Waiting {
  id: string;
  change: DetailChange;
  /** The snapshot has listed it in the queue. */
  seen: boolean;
}

export interface Ended {
  change: DetailChange;
  /** Why it was refused; absent = saved. */
  error?: TrackerErrorInfo;
}

export function createWaiting(snapshot: () => TrackerSnapshot) {
  // Changes still queued when the section opens are reported too.
  let waiting: Waiting[] = (snapshot().pendingDetails ?? []).flatMap((p) =>
    p.written ? [] : [{ id: p.id, change: p.change, seen: true }],
  );
  const queued = (id: string) =>
    (snapshot().pendingDetails ?? []).some((p) => p.id === id);

  return {
    /** Whether the change with this `ref` still waits. */
    holds: (ref: string | undefined): boolean =>
      ref !== undefined && waiting.some((w) => w.change.ref === ref),
    add(id: string, change: DetailChange): void {
      waiting.push({ id, change, seen: queued(id) });
    },
    drop(id: string): void {
      waiting = waiting.filter((w) => w.id !== id);
    },
    /** The changes that have ended since the last call; `idle` once none waits. */
    settle(): { ended: Ended[]; idle: boolean } {
      const ended: Ended[] = [];
      /** Why each naming change was refused: what cites it ends with it. */
      const refused = new Map<string, TrackerErrorInfo>();
      waiting = waiting.filter((w) => {
        const { needs, ref } = w.change;
        const end =
          needs !== undefined && refused.has(needs)
            ? { error: refused.get(needs) }
            : snapshot().settledDetails?.find((s) => s.id === w.id);
        if (end) {
          ended.push({
            change: w.change,
            ...(end.error ? { error: end.error } : {}),
          });
          if (end.error && ref !== undefined) refused.set(ref, end.error);
          return false;
        }
        if (queued(w.id)) {
          w.seen = true;
          return true;
        }
        // Gone untold (discarded): there is nothing to say.
        return !w.seen;
      });
      return { ended, idle: waiting.length === 0 };
    },
  };
}
