import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { MemoryBackend } from "@/backends/memory";
import type { WriteOp } from "@/backends/types";
import type { RemovedDetail } from "@/tracker/details";
import { must } from "@@/test/helpers/must";
import { chromeStores } from "../stores";
import { nameGoes, runEntry } from "./detail-writes";
import { WriteQueue } from "./queue";

const removed: RemovedDetail = {
  name: "Phone",
  value: "1",
  after: null,
  offset: 1,
  row: 1,
  twins: 0,
};
const remove: WriteOp = {
  type: "changeDetail",
  change: { kind: "remove", name: "Phone" },
};

beforeEach(() => fakeBrowser.reset());

describe("a removal with its Undo behind it", () => {
  it("gives the Undo the row that an earlier try of it took", async () => {
    const queue = new WriteQueue({ now: () => 1000 });
    const { id } = await queue.push(remove);
    await queue.attempt(id, { value: "1", removed });
    // Queued while that try was out, so without the row.
    await queue.push(
      {
        type: "changeDetail",
        change: { kind: "restore", ...removed, value: "" },
      },
      undefined,
      { undoes: { id, found: false } },
    );
    const entries = await queue.load();
    // The row kept in the browser may be gone by the time the Undo is written.
    await runEntry(
      {
        queue,
        stores: chromeStores(),
        deps: { now: () => 1000 },
        awaited: () => true,
      },
      new MemoryBackend(),
      must(entries[0]),
      entries,
    );
    expect((await queue.load())[1]).toMatchObject({
      op: { change: { kind: "restore", value: "1" } },
      undoes: { id, found: true },
    });
  });
});

describe("nameGoes", () => {
  it.each([
    ["this tracker", "google-sheets:a", "Conflict"],
    ["another tracker", "google-sheets:b", undefined],
  ])("a waiting removal for %s", async (_, target, code) => {
    const queue = new WriteQueue({ now: () => 1000 });
    await queue.push(remove, target);
    const goes = nameGoes(remove, await queue.load(), "google-sheets:a");
    expect(goes?.code).toBe(code);
  });
});
