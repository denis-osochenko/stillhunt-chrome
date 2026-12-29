import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import type { RemovedRow } from "@/backends/ops/detail-ops";
import { REMOVED_CAP, removedRowsStore as store } from "./removed-rows";

const row = (name: string): RemovedRow => ({
  row: 1,
  name,
  value: "v",
  copies: 1,
  above: null,
  below: null,
  header: ["Name", "Value"],
});

describe("removedRowsStore", () => {
  beforeEach(() => fakeBrowser.reset());

  it("gives a row back for its token and tracker only", async () => {
    await store.keep("t1", "m1", row("A"));
    await store.keep("t2", "m1", row("B"));
    expect(await store.read("t1", "m1")).toEqual(row("A"));
    expect(await store.read("t1", "m2")).toBeNull();
    expect(await store.read("t3", "m1")).toBeNull();
    await store.clear();
    expect(await store.read("t1", "m1")).toBeNull();
  });

  it("replaces the row of a token and keeps the newest ten", async () => {
    await store.keep("t0", "m1", row("old"));
    await store.keep("t0", "m1", row("new"));
    expect((await store.read("t0", "m1"))?.name).toBe("new");
    for (let i = 1; i <= REMOVED_CAP; i++)
      await store.keep(`t${i}`, "m1", row(`${i}`));
    expect(await store.read("t0", "m1")).toBeNull();
    expect((await store.read("t1", "m1"))?.name).toBe("1");
  });

  it("skips what it cannot read", async () => {
    await fakeBrowser.storage.local.set({
      "sh:removed": [null, { token: "t", target: "m1", row: { name: "A" } }],
    });
    expect(await store.read("t", "m1")).toBeNull();
    await fakeBrowser.storage.local.set({ "sh:removed": "x" });
    expect(await store.read("t", "m1")).toBeNull();
  });
});
