/** my-details HLD §3: the page sends one change at a time; the next one waits for the answer. */
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { DetailOp } from "@/tracker/details";

export interface Change {
  /** The row it belongs to. */
  readonly row: number;
  /** What it does to the list on screen, before and after it is saved. */
  readonly op: DetailOp;
  /** `undo` puts the row of an earlier removal back. */
  readonly kind: "change" | "undo";
  readonly removalId?: string;
  state: "waiting" | "sent" | "settled";
}

export interface ChainDeps {
  send: (c: Change) => Promise<WriteOutcome>;
  /** The answer to a change; a thrown error is a failure. */
  settle: (c: Change, out: WriteOutcome) => void;
  asFailure: (e: unknown) => WriteOutcome;
}

/**
 * The worker stopped before it answered: it may have stored the change, or not. Every
 * change is safe to repeat, so it is asked again. An error of the worker's own has a code.
 */
const answerLost = (e: unknown): boolean => {
  const code = (e as { code?: unknown } | null)?.code;
  return code === undefined || code === "Unknown";
};

export function createSendChain({ send, settle, asFailure }: ChainDeps) {
  /** Oldest first. A settled one stays until the tracker's copy shows it. */
  let changes: Change[] = [];

  const unfinished = (c: Change) => c.state !== "settled";

  async function run(c: Change): Promise<void> {
    c.state = "sent";
    let out: WriteOutcome;
    try {
      out = await send(c).catch((e) => {
        if (!answerLost(e)) throw e;
        return send(c);
      });
    } catch (e) {
      out = asFailure(e);
    }
    c.state = "settled";
    // Taken out meanwhile: another tracker is connected, the answer is not for this list.
    const live = changes.includes(c);
    if (out.status === "failed") remove((x) => x === c);
    if (live) settle(c, out);
    next();
  }

  function next(): void {
    if (changes.some((c) => c.state === "sent")) return;
    const c = changes.find((x) => x.state === "waiting");
    if (c) void run(c);
  }

  /** Takes out the changes that match and returns them. */
  function remove(match: (c: Change) => boolean): Change[] {
    const out = changes.filter(match);
    changes = changes.filter((c) => !match(c));
    return out;
  }

  /** A waiting change behind an unfinished one of the same row: it must not be sent without that answer. */
  const blocked = (c: Change): boolean =>
    c.state === "waiting" &&
    changes
      .slice(0, changes.indexOf(c))
      .some((e) => e.row === c.row && unfinished(e));

  return {
    get changes(): readonly Change[] {
      return changes;
    },
    push(c: Omit<Change, "state">): void {
      changes.push({ ...c, state: "waiting" });
      next();
    },
    remove,
    /** The page is closing: whatever does not depend on an open answer is sent now. */
    flush(): void {
      for (const c of changes.filter(
        (x) => x.state === "waiting" && !blocked(x),
      ))
        void run(c);
    },
    /** Closing the page now would lose a change. */
    get losesOnClose(): boolean {
      return changes.some(blocked);
    },
  };
}
