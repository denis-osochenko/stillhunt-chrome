import { vi } from "vitest";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  applyDetailChange,
  type Detail,
  type DetailChange,
  type DetailEdit,
} from "@/tracker/details";
import type { DetailRequest } from "@/service/contract/tracker-rpc";
import { must } from "./must";
import { settingsSnap } from "./settings";

export const DETAILS: readonly Detail[] = [
  { name: "Full name", value: "Ann Lee" },
  { name: "Email", value: "ann@example.test" },
  { name: "GitHub", value: "" },
];

/** A loaded tracker with these details. */
export const detailsSnap = (
  details: readonly Detail[] = DETAILS,
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot => settingsSnap({ details: [...details], ...over });

export const offline = (id = "q1"): WriteOutcome => ({
  status: "queued",
  error: { code: "Offline", message: "x" },
  id,
});
export const refusal = (code: string, message: string): WriteOutcome => ({
  status: "failed",
  error: { code: code as never, message },
});

/**
 * The worker as the section sees it: it applies each change to its own list. The next answers can be
 * set by `answers`, and `hold()` keeps every call open until the function it returns runs.
 */
export function fakeWorker(start: readonly Detail[] = DETAILS) {
  let list: Detail[] = [...start];
  let gate: Promise<void> = Promise.resolve();
  const answers: Array<WriteOutcome | Error> = [];
  const changes: DetailEdit[] = [];
  /** What the worker kept of each removal. */
  const kept = new Map<string, DetailChange>();
  /** Refused changes, for those that build on them: the name the row kept, or the same answer. */
  const refused = new Map<string, { kept?: string; answer: WriteOutcome }>();
  const calls: string[] = [];
  const acked: string[][] = [];

  const rpc = vi.fn(async (method: string, params: unknown) => {
    calls.push(method);
    if (method === "tracker.load") return detailsSnap(list);
    if (method === "tracker.ackFailed") {
      acked.push((params as { ids: string[] }).ids);
      return undefined;
    }
    const { id, after = "", ...sent } = params as DetailRequest;
    if (method === "tracker.changeDetail") changes.push(sent.change);
    await gate;
    const on = refused.get(after);
    const change = on?.kept ? { ...sent.change, name: on.kept } : sent.change;
    const set = on && !on.kept ? on.answer : answers.shift();
    if (set instanceof Error) throw set;
    if (set?.status === "failed")
      refused.set(id, {
        answer: set,
        ...(change?.kind === "set" ? { kept: change.name } : {}),
      });
    if (set !== undefined) return set;
    if (method === "tracker.undoRemoval") {
      list = applyDetailChange(list, must(kept.get(id)));
      return { status: "done", result: { details: list } };
    }
    if (change.kind === "remove") {
      const at = list.findIndex((d) => d.name === change.name);
      kept.set(id, {
        kind: "restore",
        ...must(list[at]),
        after: list[at - 1]?.name ?? null,
        offset: 1,
        row: at + 1,
        twins: 0,
      });
    }
    list = applyDetailChange(list, change);
    return { status: "done", result: { details: list } };
  });
  return {
    rpc,
    answers,
    changes,
    calls,
    acked,
    hold(): () => void {
      let open!: () => void;
      gate = new Promise((r) => (open = r));
      return open;
    },
  };
}
