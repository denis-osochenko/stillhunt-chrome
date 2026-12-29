import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import type { WriteOp } from "@/backends/types";
import type { RemovedDetail } from "@/tracker/details";
import {
  dependentChanges,
  failedDetailStore,
  removedDetailStore,
  toFailedDetail,
  toPendingDetail,
} from "./details";
import type { QueueEntry } from "./queue";

const entry = (op: WriteOp, id = "e"): QueueEntry => ({
  id,
  op,
  createdAt: 1,
  attempts: 0,
});
const row = (name = "Phone"): RemovedDetail => ({
  name,
  value: "1",
  after: null,
  offset: 1,
  twins: 1,
  rowIndex: 1,
  cells: [name, "1"],
  data: [{ note: "n" }],
});
const set = (name: string): WriteOp => ({
  type: "setDetail",
  name,
  value: "v",
});
const other: WriteOp = { type: "setSetting", key: "freshHours", value: "1" };

describe("toPendingDetail and toFailedDetail", () => {
  it("shows changes to the details only, a restore without the copied cells", () => {
    expect(toPendingDetail(entry(other))).toBeNull();
    expect(toPendingDetail(entry(set("Phone")))).toEqual({
      id: "e",
      op: set("Phone"),
    });
    const shown = toPendingDetail(entry({ type: "restoreDetail", row: row() }));
    expect(shown?.op).toMatchObject({ type: "restoreDetail" });
    expect(JSON.stringify(shown)).not.toContain("note");
  });
  it("names the detail of a failure", () => {
    const error = { code: "RowNotFound", message: "gone" } as const;
    expect(toFailedDetail(entry(other), error, 5)).toBeNull();
    expect(
      toFailedDetail(entry({ type: "restoreDetail", row: row() }), error, 5),
    ).toEqual({ id: "e", name: "Phone", error, at: 5 });
  });
});

describe("dependentChanges", () => {
  const rename = (name: string, to: string): WriteOp => ({
    type: "renameDetail",
    name,
    to,
    value: "",
  });
  it("finds the later changes to a name that was never made, along renames", () => {
    const later = [
      entry(set("Phone"), "old"),
      entry(set("mobile"), "a"),
      entry(rename("Mobile", "Cell"), "b"),
      entry(other, "x"),
      entry({ type: "removeDetail", name: "Cell", id: "r" }, "c"),
      entry({ type: "addDetail", name: "Mobile", value: "" }, "own"),
    ];
    expect(
      dependentChanges(entry(rename("Phone", "Mobile")), later).map(
        (e) => e.id,
      ),
    ).toEqual(["a", "b", "c"]);
    expect(
      dependentChanges(
        entry({ type: "addDetail", name: "Mobile", value: "" }),
        later,
      ),
    ).toHaveLength(3);
    const restore = entry({ type: "restoreDetail", row: row("Mobile") });
    expect(dependentChanges(restore, later)).toHaveLength(3);
    expect(dependentChanges(entry(set("Mobile")), later)).toEqual([]);
  });
});

describe("removedDetailStore", () => {
  beforeEach(() => fakeBrowser.reset());
  it("keeps the last five rows, one per removal", async () => {
    for (let i = 0; i < 6; i++) await removedDetailStore.keep(`${i}`, row());
    await removedDetailStore.keep("5", row("Email"));
    expect(await removedDetailStore.get("0")).toBeUndefined();
    expect((await removedDetailStore.get("1"))?.name).toBe("Phone");
    expect((await removedDetailStore.get("5"))?.name).toBe("Email");
    await removedDetailStore.clear();
    expect(await removedDetailStore.get("5")).toBeUndefined();
  });
});

describe("failedDetailStore", () => {
  beforeEach(() => fakeBrowser.reset());
  it("drops stored values of another shape", async () => {
    await fakeBrowser.storage.local.set({ "sh:failedDetails": [{ id: "1" }] });
    expect(await failedDetailStore.read()).toEqual([]);
  });
});
