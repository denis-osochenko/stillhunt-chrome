import { vi } from "vitest";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  applyDetailChange,
  type Detail,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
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

/** What the backend remembers of a removed row. */
export const removedRow = (name: string, value: string): RemovedDetail => ({
  name,
  value,
  after: "Email",
  offset: 1,
  row: 3,
  data: "[]",
});

/**
 * The worker as the section sees it: it applies each change to its own list. The next answers can be
 * set by `answers`, and `hold()` keeps every call open until the function it returns runs.
 */
export function fakeWorker(start: readonly Detail[] = DETAILS) {
  let list: Detail[] = [...start];
  let gate: Promise<void> = Promise.resolve();
  const answers: Array<WriteOutcome | Error> = [];
  const cancel: Array<"cancelled" | "notFound"> = [];
  const changes: DetailChange[] = [];
  const calls: string[] = [];
  const acked: string[][] = [];

  const rpc = vi.fn(async (method: string, params: unknown) => {
    calls.push(method);
    if (method === "tracker.ackFailed") {
      acked.push((params as { ids: string[] }).ids);
      return undefined;
    }
    if (method === "tracker.cancelPending") {
      await gate;
      return cancel.shift() ?? "notFound";
    }
    const change = params as DetailChange;
    changes.push(change);
    await gate;
    const set = answers.shift();
    if (set instanceof Error) throw set;
    if (set !== undefined) return set;
    const before = list.find((d) => d.name === change.name);
    list = applyDetailChange(list, change);
    return {
      status: "done",
      result: {
        details: list,
        ...(change.kind === "remove" && before
          ? { removed: removedRow(before.name, before.value) }
          : {}),
      },
    };
  });
  return {
    rpc,
    answers,
    cancel,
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
