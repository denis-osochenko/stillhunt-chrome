import { flushSync } from "svelte";
import { afterEach } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { DetailRequest } from "@/service/contract/tracker-rpc";
import type { Detail } from "@/tracker/details";
import {
  createDetailsController,
  type FocusTarget,
  type Leave,
} from "@/ui/settings/my-details/controller.svelte";
import type { Field } from "@/ui/settings/my-details/detail-rows";
import { must } from "./must";
import { DETAILS, detailsSnap, fakeWorker } from "./my-details";

let stop = () => {};
afterEach(() => stop());

/** The controller of the My details section over a worker that applies each change to its own list. */
export function make(details: readonly Detail[] = DETAILS) {
  let current = $state.raw(detailsSnap(details));
  const worker = fakeWorker(details);
  const focus: Array<FocusTarget & { ifOnUndo?: boolean }> = [];
  let ctl!: ReturnType<typeof createDetailsController>;
  stop = $effect.root(() => {
    ctl = createDetailsController({
      rpc: worker.rpc as never,
      snapshot: () => current,
      focus: (to, ifOnUndo) =>
        focus.push({ ...to, ...(ifOnUndo ? { ifOnUndo } : {}) }),
    });
  });
  flushSync();
  const row = (name: string) => must(ctl.rows.find((r) => r.name === name));
  return {
    ctl,
    worker,
    focus,
    row,
    list: () => ctl.rows.map((r) => [r.name, r.value]),
    push: (s: TrackerSnapshot) => {
      current = s;
      flushSync();
    },
    /** What was sent to change a detail, in order. */
    requests: (): DetailRequest[] =>
      worker.rpc.mock.calls
        .filter(([m]) => m === "tracker.changeDetail")
        .map(([, params]) => params as DetailRequest),
    /** Types into a field and leaves it. */
    edit(id: number, field: Field, text: string, how: Leave = "field") {
      ctl.type(id, field, text);
      ctl.leave(id, field, how);
    },
    /** A new row; returns its id. */
    add(): number {
      ctl.add();
      return must(ctl.rows.at(-1)).id;
    },
  };
}
/** Lets every running send finish. */
export const settled = () => new Promise((r) => setTimeout(r));
