import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  onSnapshot,
  readSnapshot,
  staleSnapshot,
  writeSnapshot,
  type TrackerSnapshot,
} from "./snapshot";

const snap = (n: number): TrackerSnapshot => ({
  backend: "memory",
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

  it("writeSnapshot also stores the page projection in session storage", async () => {
    await writeSnapshot(snap(3));
    expect(
      (await fakeBrowser.storage.session.get("sh:page"))["sh:page"],
    ).toEqual({ rows: [], loadedAt: 3, freshMinutes: 720, tones: {} });
  });
});

describe("staleSnapshot", () => {
  const handle = (id: string) =>
    ({ kind: "memory", source: { name: "Mem", id } }) as never;
  const err = { code: "Offline", message: "x" } as never;
  const counts = { pendingWrites: 0, droppedWrites: 0 };

  it("keeps the row link of a copy of the same tracker", () => {
    const prev = { ...snap(5), mainTabId: 7 };
    const out = staleSnapshot(handle("m"), prev, false, err, counts);
    expect(out.mainTabId).toBe(7);
    expect(out.loadedAt).toBe(5);
  });

  it("drops it for another tracker", () => {
    const prev = { ...snap(5), mainTabId: 7 };
    const out = staleSnapshot(handle("other"), prev, false, err, counts);
    expect(out.mainTabId).toBeUndefined();
    expect("mainTabId" in out).toBe(false);
  });
});
