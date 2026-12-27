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

  it("keeps the details of a copy of the same tracker, null included", () => {
    for (const details of [null, [], [{ name: "a", value: "1" }]]) {
      const prev = { ...snap(5), details };
      expect(staleSnapshot(handle("m"), prev, false, err, counts).details).toBe(
        details,
      );
      expect(
        "details" in staleSnapshot(handle("other"), prev, false, err, counts),
      ).toBe(false);
    }
    expect(
      "details" in staleSnapshot(handle("m"), snap(5), false, err, counts),
    ).toBe(false);
  });
});

describe("freshSnapshot", () => {
  const handle = { kind: "google-sheets", source: { id: "m" } } as never;
  const fresh = (s: TrackerSnapshot) => freshSnapshot(s, handle, 100, 10, 0);

  it("takes a copy that says what the My details tab holds", () => {
    const copy = { ...snap(5), details: null, pendingDetails: [] };
    expect(fresh(copy)).toBe(copy);
  });

  it("refuses a copy without details, and one with waiting changes", () => {
    expect(fresh(snap(5))).toBeNull();
    expect(
      fresh({
        ...snap(5),
        details: [],
        pendingDetails: [
          { id: "1", change: { kind: "add", name: "a", value: "" } },
        ],
      }),
    ).toBeNull();
  });
});
