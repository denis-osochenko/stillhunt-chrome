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

  it("keeps the details of the same tracker only (my-details PRD §5.3)", () => {
    const details = [{ name: "Phone", value: "007" }];
    const prev = { ...snap(5), details };
    const of = (id: string, p: TrackerSnapshot) =>
      staleSnapshot(handle(id), p, false, err, counts);
    expect(of("m", prev).details).toEqual(details);
    expect("details" in of("other", prev)).toBe(false);
    expect("details" in of("m", snap(5))).toBe(false);
  });

  it("drops it for another tracker", () => {
    const prev = { ...snap(5), mainTabId: 7 };
    const out = staleSnapshot(handle("other"), prev, false, err, counts);
    expect(out.mainTabId).toBeUndefined();
    expect("mainTabId" in out).toBe(false);
  });
});

describe("freshSnapshot and My details (my-details HLD §2)", () => {
  const handle = {
    kind: "google-sheets",
    source: { name: "Mem", id: "m" },
  } as never;
  const hit = (s: TrackerSnapshot) => freshSnapshot(s, handle, 100, 10, 0);

  it("does not stand in for a load when it never read them, or has not read back a change", () => {
    const full: TrackerSnapshot = { ...snap(5), details: [] };
    expect(hit(full)).toBe(full);
    expect(hit(snap(5))).toBeNull();
    const change = { type: "addDetail", name: "A", value: "" } as const;
    expect(
      hit({ ...full, pendingDetails: [{ id: "1", change, written: true }] }),
    ).toBeNull();
  });
});
