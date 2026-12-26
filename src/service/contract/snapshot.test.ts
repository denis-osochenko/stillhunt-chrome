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
  details: [],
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

  it("a copy stored before details existed reads with no details", async () => {
    const older: Partial<TrackerSnapshot> = snap(1);
    delete older.details;
    await fakeBrowser.storage.local.set({ "sh:snapshot": older });
    expect(await readSnapshot()).toEqual(snap(1));
    expect((await readSnapshot())?.details).toEqual([]);
  });

  it("keeps the stored details and passes them to onSnapshot", async () => {
    const details = [{ name: "Email", value: "a@example.com" }];
    const cb = vi.fn();
    const off = onSnapshot(cb);
    await writeSnapshot({ ...snap(1), details });
    off();
    expect(await readSnapshot()).toEqual({ ...snap(1), details });
    expect(cb).toHaveBeenCalledWith({ ...snap(1), details });
  });

  it("onSnapshot gives a stored copy without details an empty list", async () => {
    const older: Partial<TrackerSnapshot> = snap(1);
    delete older.details;
    const cb = vi.fn();
    const off = onSnapshot(cb);
    await fakeBrowser.storage.local.set({ "sh:snapshot": older });
    off();
    expect(cb).toHaveBeenCalledWith(snap(1));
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
});
