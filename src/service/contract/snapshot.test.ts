import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  onSnapshot,
  readSnapshot,
  writeSnapshot,
  type TrackerSnapshot,
} from "./snapshot";

const snap = (n: number): TrackerSnapshot => ({
  backend: "google-sheets",
  source: { name: "Mem", id: "m" },
  schema: null,
  rows: [],
  unknownLabels: [],
  loadedAt: n,
  stale: false,
  pendingWrites: 0,
  readOnly: false,
});

describe("snapshot store", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("reads null before anything is stored, then what was written under sh:snapshot", async () => {
    expect(await readSnapshot()).toBeNull();
    await writeSnapshot(snap(1));
    expect(await readSnapshot()).toEqual(snap(1));
    expect(
      (await fakeBrowser.storage.local.get("sh:snapshot"))["sh:snapshot"],
    ).toEqual(snap(1));
  });

  it("onSnapshot is called with each new snapshot until unsubscribed", async () => {
    const cb = vi.fn();
    const off = onSnapshot(cb);
    await writeSnapshot(snap(1));
    await fakeBrowser.storage.local.set({ "sh:queue": [] });
    off();
    await writeSnapshot(snap(2));
    expect(cb.mock.calls).toEqual([[snap(1)]]);
  });

  it("a snapshot without a rows array reads as null", async () => {
    await fakeBrowser.storage.local.set({ "sh:snapshot": { loadedAt: 1 } });
    expect(await readSnapshot()).toBeNull();
    await fakeBrowser.storage.local.set({
      "sh:snapshot": { rows: "nope" },
    });
    expect(await readSnapshot()).toBeNull();
    await fakeBrowser.storage.local.set({ "sh:snapshot": "text" });
    expect(await readSnapshot()).toBeNull();
  });

  it.each([null, [], [{ name: "a", value: "" }]])(
    "keeps the details %j",
    async (details) => {
      await writeSnapshot({ ...snap(1), details });
      expect((await readSnapshot())?.details).toEqual(details);
    },
  );

  it.each(["text", 5, {}, [null], [{ name: "a" }], [{ name: 1, value: "" }]])(
    "drops the malformed details %j and keeps the rest",
    async (details) => {
      const cb = vi.fn();
      const off = onSnapshot(cb);
      await fakeBrowser.storage.local.set({
        "sh:snapshot": { ...snap(1), details },
      });
      off();
      expect(await readSnapshot()).toEqual(snap(1));
      expect(cb).toHaveBeenCalledWith(snap(1));
    },
  );
});
