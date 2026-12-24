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
});

describe("canWrite for an Excel tracker", () => {
  it("is false while the file can't be used; a Google sheet queues instead", () => {
    const error = { code: "FileAccess" as const, message: "" };
    expect(canWrite(snap({ backend: "excel" }))).toBe(true);
    expect(canWrite(snap({ backend: "excel", error }))).toBe(false);
    expect(canWrite(snap({ error: { code: "Offline", message: "" } }))).toBe(
      true,
    );
  });
});
