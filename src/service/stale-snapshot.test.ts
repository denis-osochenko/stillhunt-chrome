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

  it("is read-only and keeps the file's stamp when the file cannot be used", () => {
    const prev = { ...snap(5), fileStamp: "s1" };
    for (const code of [
      "AccessNeeded",
      "FileProblem",
      "FileNotHere",
    ] as const) {
      const error = { code, message: "x" };
      const out = staleSnapshot(handle("m"), prev, false, error, counts);
      expect(out).toMatchObject({ readOnly: true, fileStamp: "s1" });
    }
    const other = staleSnapshot(handle("other"), prev, false, err, counts);
    expect("fileStamp" in other).toBe(false);
  });

  it("treats a file without a tracker's columns as a file problem", () => {
    const cause = { code: "SchemaInvalid", message: "x" } as const;
    const file = { ...(handle("m") as object), local: true } as never;
    expect(staleSnapshot(file, snap(5), false, cause, counts)).toMatchObject({
      readOnly: true,
      loadedAt: 5,
      error: {
        code: "FileProblem",
        message: "Can't use “Mem”: it has no “Company” and “Title” columns.",
      },
    });
    const sheet = staleSnapshot(handle("m"), snap(5), false, cause, counts);
    expect(sheet).toMatchObject({ readOnly: false, error: cause });
  });
});
