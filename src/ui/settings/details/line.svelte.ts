// my-details HLD §5: what the line under the list says.
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { isApplied, type DetailChange } from "@/tracker/details";
import { describeError } from "@/ui/shared/error-text";
import type { Services } from "@/ui/shared/services";
import { describeOutcome } from "../sections/outcome";
import type { Answer } from "./queue";

export const problem = (a: Answer): string =>
  a.status === "thrown" ? a.message : (describeOutcome(a) ?? "");

export function createLine(rpc: Services["rpc"]) {
  let status = $state("");
  let alert = $state("");
  /** The last change, while it waits, and the status once the sheet has it. */
  let waiting: { change: DetailChange; saved: string | null } | null = null;
  /** Grows with every new change: only the last one may set the status. */
  let turn = 0;
  const told: string[] = [];

  /** Tells failures nobody has told yet; they stay when what waited behind them is saved. */
  function reportFailures(s: TrackerSnapshot) {
    const fresh = (s.failed ?? []).filter(
      (f) => f.type === "detail" && !told.includes(f.id),
    );
    if (fresh.length === 0) return;
    const ids = fresh.map((f) => f.id);
    told.push(...ids);
    waiting = null;
    alert = fresh
      .map(
        (f) => `Could not save ${f.company}: ${describeError(f.error).message}`,
      )
      .join(" ");
    // Unacknowledged records only come back on the next visit.
    void Promise.resolve(rpc("tracker.ackFailed", { ids })).catch(() => {});
  }

  return {
    get status() {
      return status;
    },
    get alert() {
      return alert;
    },
    set alert(text: string) {
      alert = text;
    },
    /** A new change empties the line; answers its turn. */
    next(): number {
      status = alert = "";
      waiting = null;
      return ++turn;
    },
    /** The outcome of the change of that turn; an earlier one leaves the status to the last. */
    say(mine: number, text: string) {
      if (mine === turn) status = text;
    },
    /** The change waits: says so until it is over, then `saved` if the sheet has it. */
    waits(mine: number, answer: Answer, change: DetailChange, saved: string) {
      alert = problem(answer);
      waiting = { change, saved: mine === turn ? saved : null };
    },
    sync(s: TrackerSnapshot) {
      // First: a refused rename looks saved when another row has the new name.
      reportFailures(s);
      const id = waiting?.change.id;
      if (waiting && !(s.pendingDetails ?? []).some((c) => c.id === id)) {
        // It may have been discarded as well.
        const { change, saved } = waiting;
        if (saved !== null && isApplied(s.details ?? [], change))
          status = saved;
        alert = "";
        waiting = null;
      }
    },
  };
}
