/** The My details section's controller with a worker the test answers for. */
import { vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { Detail } from "@/tracker/details";
import { createDetails } from "@/ui/settings/details/controller.svelte";
import type { Services } from "@/ui/shared/services";
import { must } from "./must";
import { settingsSnap } from "./settings";

export const done: WriteOutcome = { status: "done", result: null };
export const queued: WriteOutcome = {
  status: "queued",
  id: "w1",
  error: { code: "Offline", message: "" },
};
export const refused = (
  code: "Forbidden" | "RowNotFound" | "Duplicate" | "Conflict",
  message = "",
): WriteOutcome => ({ status: "failed", error: { code, message } });
const flush = () => new Promise((r) => setTimeout(r));

export const LIST: Detail[] = [
  { name: "Phone", value: "+48 555" },
  { name: "GitHub", value: "gh.test/a" },
  { name: "Website", value: "" },
];
export const snap = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({ details: LIST, ...over });

/** Every call waits for `answer`, oldest first. */
export function setup(over: Partial<TrackerSnapshot> = {}) {
  const open: ((o: WriteOutcome | Error) => void)[] = [];
  const rpc = vi.fn((...[method]: [method: string, args: unknown]) =>
    method === "tracker.ackFailed"
      ? Promise.resolve()
      : new Promise<WriteOutcome>((ok, no) =>
          open.push((o) => (o instanceof Error ? no(o) : ok(o))),
        ),
  );
  const c = createDetails(rpc as never as Services["rpc"]);
  c.update(snap(over));
  const row = (name: string) =>
    must(c.rows.find((r) => r.saved?.name === name));
  const type = (name: string, text: { name?: string; value?: string }) => {
    const r = row(name);
    Object.assign(r, text);
    c.commit(r);
    return r;
  };
  /** An Error is a worker that stopped before it answered. */
  const answer = async (o: WriteOutcome | Error) => {
    must(open.shift())(o);
    await flush();
  };
  return {
    c,
    rpc,
    row,
    type,
    answer,
    /** What the fields show, row by row. */
    texts: () => c.rows.map((r) => [r.name, r.value]),
    names: () => c.rows.map((r) => r.name),
    sent: () =>
      rpc.mock.calls
        .filter(([m]) => m !== "tracker.ackFailed")
        .map(([, a]) => a),
  };
}
