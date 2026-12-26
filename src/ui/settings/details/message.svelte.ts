// my-details HLD §7: the message line. It tells what became of the last change, and of earlier ones that waited in the queue.
import { SvelteMap, SvelteSet } from "svelte/reactivity";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { DetailChange, RemovedDetail } from "@/tracker/details";
import { describeOutcome } from "../outcome";
import { shows, waitingDetails } from "./row-list";

export type Failed = Extract<WriteOutcome, { status: "failed" }>;

/** A change answered "queued": `text` replaces its message once it is saved. */
interface Waiting {
  id: string;
  change: DetailChange;
  text: string;
  /** Seen as written in a copy. */
  written?: boolean;
}

export const failureText = (out: Failed): string =>
  out.error.code === "RowNotFound"
    ? out.error.message
    : (describeOutcome(out) ?? "");

export function createMessage() {
  let shown = $state("");
  let waiting = $state.raw<Waiting | null>(null);
  /** What a copy said about earlier changes since the last one was sent: its own message must not hide that. */
  let late = "";
  /** Failures already shown. */
  const reported = new SvelteSet<string>();
  /** The rows that queued removals take out, by queue entry, as the sheet had them. */
  const taken = new SvelteMap<string, RemovedDetail>();

  const say = (text: string): void => {
    shown = [late, text].filter((t) => t !== "").join(" ");
  };

  function clear(): void {
    shown = "";
    late = "";
  }

  return {
    get text() {
      return shown;
    },
    say,
    clear,
    /** A new change starts: the line is for that one now. */
    start(): void {
      clear();
      waiting = null;
    },
    /** The change is queued; `follow` tells how it ends. */
    wait(id: string, change: DetailChange, text: string): void {
      waiting = { id, change, text };
    },
    takenBy: (id: string): RemovedDetail | undefined => taken.get(id),
    reset(): void {
      clear();
      waiting = null;
      taken.clear();
    },
    /** Reads a copy. Returns the queue entries that ended without being written, and which of them failed. */
    follow(now: TrackerSnapshot): { gone: string[]; failed: string[] } {
      const w = waiting;
      const inQueue = waitingDetails(now);
      for (const p of inQueue)
        if (p.sent?.removed) taken.set(p.id, p.sent.removed);
      const failures = (now.failed ?? []).filter(
        (f) => f.type === "changeDetails" && !reported.has(f.id),
      );
      const failed = failures.map((f) => f.id);
      if (failures.length > 0) {
        for (const id of failed) reported.add(id);
        if (w && failed.includes(w.id)) waiting = null;
        // Each refusal can come in a copy of its own.
        const texts = failures.map((f) =>
          failureText({ status: "failed", error: f.error }),
        );
        late = [late, ...texts.reverse()].filter((t) => t !== "").join(" ");
        say("");
        return { gone: failed, failed };
      }
      if (!w) return { gone: [], failed };
      const there = inQueue.find((p) => p.id === w.id);
      if (there) {
        if (there.written && !w.written) waiting = { ...w, written: true };
        return { gone: [], failed };
      }
      waiting = null;
      if (w.written || shows(now.details ?? [], w.change)) {
        say(w.text);
        return { gone: [], failed };
      }
      // The user discarded the waiting changes.
      say("");
      return { gone: [w.id], failed };
    },
  };
}
