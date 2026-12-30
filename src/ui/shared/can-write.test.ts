import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { canWrite } from "./can-write";

const snap = (over: Partial<TrackerSnapshot>): TrackerSnapshot => ({
  backend: "google-sheets",
  source: { name: "Mem", id: "m" },
  schema: null,
  rows: [],
  unknownLabels: [],
  readOnly: false,
  loadedAt: 1,
  stale: false,
  pendingWrites: 0,
  ...over,
});

describe("canWrite", () => {
  it("is false without a snapshot", () => {
    expect(canWrite(null)).toBe(false);
  });

  it("is false when no backend is connected", () => {
    expect(canWrite(snap({ backend: null }))).toBe(false);
  });

  it("is false when the sheet is read-only", () => {
    expect(canWrite(snap({ readOnly: true }))).toBe(false);
  });

  it("is false when the file needs access, has a problem or is not on this computer", () => {
    for (const code of ["FileAccess", "FileProblem", "FileNotHere"] as const)
      expect(
        canWrite(snap({ backend: "excel", error: { code, message: "x" } })),
        code,
      ).toBe(false);
  });

  it("stays true for an error that clears by itself", () => {
    expect(canWrite(snap({ error: { code: "Offline", message: "x" } }))).toBe(
      true,
    );
  });

  it("is true with a backend and an editable sheet", () => {
    expect(canWrite(snap({}))).toBe(true);
  });
});
