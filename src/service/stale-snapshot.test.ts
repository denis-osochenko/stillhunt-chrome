import { describe, expect, it } from "vitest";
import { freshSnapshot, staleSnapshot } from "./stale-snapshot";
import type { TrackerSnapshot } from "./contract/snapshot";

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

describe("staleSnapshot", () => {
  const handle = (id: string) =>
    ({ kind: "google-sheets", source: { name: "Mem", id } }) as never;
  const err = { code: "Offline", message: "x" } as never;
  const counts = { pendingWrites: 0, droppedWrites: 0 };

  it("keeps the details of a copy of the same tracker only", () => {
    const prev = { ...snap(5), details: [{ name: "Phone", value: "1" }] };
    const same = staleSnapshot(handle("m"), prev, false, err, counts);
    expect(same.details).toEqual(prev.details);
    const other = staleSnapshot(handle("other"), prev, false, err, counts);
    expect("details" in other).toBe(false);
  });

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

describe("freshSnapshot", () => {
  const handle = {
    kind: "google-sheets",
    source: { name: "Mem", id: "m" },
  } as never;

  it("does not stand in while a detail change is not in it", () => {
    expect(freshSnapshot(snap(5), handle, 10, 6, 0)).not.toBeNull();
    const pendingDetails = [
      { id: "1", change: { kind: "remove", name: "a" } as const },
    ];
    expect(
      freshSnapshot({ ...snap(5), pendingDetails }, handle, 10, 6, 0),
    ).toBeNull();
  });
});
