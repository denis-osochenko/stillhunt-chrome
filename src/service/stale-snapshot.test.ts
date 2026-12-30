import { describe, expect, it } from "vitest";
import { staleSnapshot } from "./stale-snapshot";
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

  it("keeps the details of the same tracker, and only of that one", () => {
    const details = [{ name: "GitHub", value: "gh" }];
    const prev = { ...snap(5), details };
    expect(staleSnapshot(handle("m"), prev, false, err, counts).details).toBe(
      details,
    );
    expect(
      staleSnapshot(handle("other"), prev, false, err, counts),
    ).not.toHaveProperty("details");
    expect(
      staleSnapshot(handle("m"), snap(5), false, err, counts),
    ).not.toHaveProperty("details");
  });
});
