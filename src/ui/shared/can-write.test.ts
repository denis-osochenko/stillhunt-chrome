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

  it("is true with a backend and an editable sheet", () => {
    expect(canWrite(snap({}))).toBe(true);
  });

  it.each(["FileAccess", "FileNotHere", "FileProblem"] as const)(
    "is false while the tracker file has %s",
    (code) => {
      expect(canWrite(snap({ error: { code, message: "m" } }))).toBe(false);
    },
  );

  it("stays true through a failed load of a Sheet", () => {
    const error = { code: "Offline" as const, message: "m" };
    expect(canWrite(snap({ error }))).toBe(true);
  });
});
