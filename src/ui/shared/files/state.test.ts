import { describe, expect, it } from "vitest";
import type { TrackerErrorCode } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { clock, fileState } from "./state";

const at = new Date(2026, 11, 22, 14, 2).getTime();
const snap = (
  code?: TrackerErrorCode,
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot => ({
  backend: "excel-file",
  source: { id: "f", name: "Jobs.xlsx" },
  schema: null,
  rows: [],
  unknownLabels: [],
  readOnly: true,
  loadedAt: at,
  stale: true,
  pendingWrites: 0,
  ...(code
    ? { error: { code, message: "it was moved, renamed or deleted" } }
    : {}),
  ...over,
});

describe("fileState", () => {
  it("names the file and what to do", () => {
    expect(fileState(snap("FileAccess"))).toEqual({
      kind: "access",
      text: "Allow access to “Jobs.xlsx” to see the latest copy and make changes.",
    });
    expect(fileState(snap("FileProblem"))).toEqual({
      kind: "problem",
      text: "Can't use “Jobs.xlsx”: it was moved, renamed or deleted. Showing the copy from 14:02.",
    });
    expect(fileState(snap("FileUnknown"))).toEqual({
      kind: "unknown",
      text: "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
    });
  });
  it("claims no copy when there is none", () => {
    expect(fileState(snap("FileProblem", { loadedAt: null }))?.text).toBe(
      "Can't use “Jobs.xlsx”: it was moved, renamed or deleted.",
    );
  });
  it("is null for a healthy file, another error and Google Sheets", () => {
    expect(fileState(null)).toBeNull();
    expect(fileState(snap())).toBeNull();
    expect(fileState(snap("Unknown"))).toBeNull();
    expect(
      fileState(snap("FileProblem", { backend: "google-sheets" })),
    ).toBeNull();
  });
  it("clock pads", () => {
    expect(clock(new Date(2026, 0, 1, 9, 5).getTime())).toBe("09:05");
  });
});
