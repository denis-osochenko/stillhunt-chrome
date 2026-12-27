// my-details HLD §4.9, §4.13: one change at a time, built when it starts.
import { toErrorInfo } from "@/errors";
import type { WriteOutcome } from "@/service/contract/outcomes";
import { isApplied, type Detail, type DetailChange } from "@/tracker/details";
import { fold } from "@/tracker/keys";
import { describeError } from "@/ui/shared/error-text";
import type { Services } from "@/ui/shared/services";

/** How a change ended: the worker's outcome, or the rpc itself throwing. */
export type Answer = WriteOutcome | { status: "thrown"; message: string };

export interface Job {
  /** What the job removes, to take it back before it starts. */
  removal?: object & { state: string };
  prepare?: () => Promise<unknown> | undefined;
  /** Built when the job starts, from the row's name at that moment. */
  build: () => DetailChange | null;
  /** What success does to the row's name; `flush` applies it in advance. */
  assume?: () => void;
  skip?: () => void;
  settle: (answer: Answer, change: DetailChange) => void;
}

type Sent = DetailChange & { id: string };

/** The name an add or a rename gives its row. */
const given = (c: DetailChange): string | null =>
  c.kind === "add" ? fold(c.name) : c.kind === "rename" ? fold(c.to) : null;

export function createSendQueue(o: {
  rpc: Services["rpc"];
  /** False once the page shows another tracker: nothing more may be sent. */
  current?: () => boolean;
  /** The page's last snapshot, and its own changes answered since. */
  known: () => {
    details: Detail[];
    pending: DetailChange[];
    settled: DetailChange[];
  };
}) {
  const queue: Job[] = [];
  /** Sent, not answered. */
  const open = new Set<Sent>();
  /** Nobody sees the answers: the worker has to record a refusal. */
  let away = false;
  let running: Job | null = null;
  /** The running job while it waits for its `prepare`: nothing of it is sent yet. */
  let preparing: Job | null = null;
  let flushing = false;

  // The worker may be stopped in the middle; the next one finishes the change.
  const answered = (
    p: Promise<WriteOutcome>,
    change: DetailChange,
  ): Promise<Answer> =>
    p.catch((e): Answer => {
      const { details, pending } = o.known();
      if (pending.some((c) => c.id === change.id))
        // The queue's id came with the answer.
        return { status: "queued", error: toErrorInfo(e), id: "" };
      if (isApplied(details, change)) return { status: "done", result: null };
      return { status: "thrown", message: describeError(e).message };
    });

  /** Gives the change its id, and names the add or rename it builds on as long as that may still be refused. */
  function link(change: DetailChange): Sent {
    const { pending, settled } = o.known();
    const from = [...pending, ...settled, ...open].findLast(
      (c) => given(c) === fold(change.name),
    );
    const follows = from?.id === undefined ? {} : { follows: from.id };
    return { id: crypto.randomUUID(), ...follows, ...change };
  }

  function unattend(ids: string[]) {
    if (ids.length > 0)
      void Promise.resolve(o.rpc("tracker.unattend", { ids })).catch(() => {});
  }

  function start(job: Job) {
    if (o.current && !o.current()) return null;
    const built = job.build();
    if (!built) {
      job.skip?.();
      return null;
    }
    if (job.removal) job.removal.state = "sending";
    const change = link(built);
    open.add(change);
    const send = () => {
      const answer = answered(
        o.rpc("tracker.changeDetails", { change }),
        change,
      );
      if (away) unattend([change.id]);
      return answer.finally(() => open.delete(change));
    };
    return { change, send };
  }

  async function pump() {
    if (running || flushing) return;
    const job = queue.shift();
    if (!job) return;
    running = job;
    try {
      const before = job.prepare?.();
      // A cancel that fails changes nothing: the restore is harmless either way.
      if (before) {
        preparing = job;
        await before.catch(() => {});
        // `flush` has sent it meanwhile.
        if (preparing !== job) return;
        preparing = null;
      }
      const started = start(job);
      if (started) job.settle(await started.send(), started.change);
    } finally {
      running = null;
      void pump();
    }
  }

  return {
    /** Whether somebody sees the answers from here on, also those still to come. */
    attend(seen: boolean) {
      if (away === !seen) return;
      away = !seen;
      if (away) unattend([...open].map((c) => c.id));
    },
    push(job: Job) {
      queue.push(job);
      void pump();
    },
    /** Drops the removal's job if it has not started; false once it has. */
    cancel(removal: Job["removal"]): boolean {
      const at = queue.findIndex((j) => j.removal === removal);
      if (at < 0) return false;
      queue.splice(at, 1);
      return true;
    },
    /** Sends `first`'s changes and all waiting ones at once: the page is closing (my-details HLD §5). */
    flush(first: () => void) {
      flushing = true;
      first();
      const prepared = preparing;
      preparing = null;
      if (prepared) queue.unshift(prepared);
      else running?.assume?.();
      for (let job = queue.shift(); job; job = queue.shift()) {
        if (job !== prepared) void job.prepare?.()?.catch(() => {});
        const started = start(job);
        if (!started) continue;
        const { settle } = job;
        void started.send().then((a) => settle(a, started.change));
        job.assume?.();
      }
      flushing = false;
    },
  };
}
