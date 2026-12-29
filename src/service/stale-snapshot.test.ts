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

  it("keeps the details of the same tracker only (my-details HLD §2)", () => {
    const details = [{ name: "Email", value: "x" }];
    const prev = { ...snap(5), details };
    const of = (id: string) =>
      staleSnapshot(handle(id), prev, false, err, counts);
    expect(of("m").details).toEqual(details);
    expect("details" in of("other")).toBe(false);
  });

  it("drops it for another tracker", () => {
    const prev = { ...snap(5), mainTabId: 7 };
    const out = staleSnapshot(handle("other"), prev, false, err, counts);
    expect(out.mainTabId).toBeUndefined();
    expect("mainTabId" in out).toBe(false);
  });
});

describe("freshSnapshot", () => {
  const handle = { kind: "google-sheets", source: { name: "Mem", id: "m" } };
  const fresh = (s: TrackerSnapshot) =>
    freshSnapshot(s, handle as never, 100, 10, 0);
  it("does not stand in for a load while the details are unknown or not up to date", () => {
    const s = { ...snap(5), details: null };
    expect(fresh(s)).toBe(s);
    expect(fresh(snap(5))).toBeNull();
    const op = { type: "setDetail", name: "Email", value: "x" } as const;
    expect(
      fresh({ ...s, pendingDetails: [{ id: "1", op, written: true }] }),
    ).toBeNull();
  });
});
