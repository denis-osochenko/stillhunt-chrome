import { PRODUCT_NAME } from "@/config";
import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  accessHover,
  accessText,
  copyNote,
  excelName,
  fileState,
  isExcel,
  problemText,
} from "./excel-tracker";

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "excel",
    source: { name: "Job tracker 2026-12.xlsx", id: "h1" },
    schema: null,
    rows: [],
    unknownLabels: [],
    readOnly: false,
    loadedAt: null,
    stale: false,
    pendingWrites: 0,
    ...over,
  };
}

describe("isExcel and excelName", () => {
  it("is true only for the excel backend", () => {
    expect(isExcel(snap())).toBe(true);
    expect(isExcel(snap({ backend: "google-sheets" }))).toBe(false);
    expect(isExcel(snap({ backend: null }))).toBe(false);
    expect(isExcel(null)).toBe(false);
  });

  it("gives the full file name, extension included", () => {
    expect(excelName(snap())).toBe("Job tracker 2026-12.xlsx");
    expect(excelName(snap({ source: null }))).toBe("");
    expect(excelName(null)).toBe("");
  });
});

describe("fileState", () => {
  it("is null for a usable Excel file and for any Google tracker", () => {
    expect(fileState(snap())).toBeNull();
    expect(fileState(null)).toBeNull();
    expect(
      fileState(
        snap({
          backend: "google-sheets",
          readOnly: true,
          error: { code: "FileAccess", message: "x" },
        }),
      ),
    ).toBeNull();
  });

  it("is access when Chrome withdrew the permission", () => {
    expect(
      fileState(
        snap({
          readOnly: true,
          stale: true,
          error: { code: "FileAccess", message: "x" },
        }),
      ),
    ).toEqual({ kind: "access" });
  });

  it("is a problem with the reason for each file error", () => {
    const reason = (code: string, message = "") =>
      fileState(
        snap({ readOnly: true, error: { code: code as never, message } }),
      );
    expect(reason("FileMissing")).toEqual({
      kind: "problem",
      reason: "it was moved, renamed or deleted",
    });
    expect(reason("FileInUse")).toEqual({
      kind: "problem",
      reason: "another program is using it",
    });
    expect(reason("FileNotWritable")).toEqual({
      kind: "problem",
      reason: "it can't be changed",
    });
    expect(reason("FileNotExcel")).toEqual({
      kind: "problem",
      reason: "it isn't a readable Excel file",
    });
    expect(reason("FileUnsupported", "a chart")).toEqual({
      kind: "problem",
      reason: `it contains a chart, which ${PRODUCT_NAME} can't keep safely`,
    });
  });

  it("is a problem when the file is read-only without an error", () => {
    expect(fileState(snap({ readOnly: true }))).toEqual({
      kind: "problem",
      reason: "it can't be changed",
    });
  });
});

describe("notice texts", () => {
  it("adds the copy time only when there is one", () => {
    const at = new Date(2026, 11, 18, 14, 2).getTime();
    expect(copyNote(at)).toBe(" Showing the copy from 14:02.");
    expect(copyNote(null)).toBe("");
  });

  it("says what can't be used, with the reason and the copy time", () => {
    const at = new Date(2026, 11, 18, 14, 2).getTime();
    expect(
      problemText("Job tracker.xlsx", "it was moved, renamed or deleted", at),
    ).toBe(
      "Can't use “Job tracker.xlsx”: it was moved, renamed or deleted. Showing the copy from 14:02.",
    );
    expect(problemText("a.xlsx", "it can't be changed", null)).toBe(
      "Can't use “a.xlsx”: it can't be changed.",
    );
  });

  it("asks for access with the file name and the Chrome sentence", () => {
    expect(accessText("a.xlsx")).toBe(
      `Allow access to “a.xlsx” to see the latest copy and make changes. If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.`,
    );
  });

  it("gives the job-site hover text with the copy time", () => {
    const at = new Date(2026, 11, 18, 14, 5).getTime();
    expect(accessHover(at)).toBe(
      `Showing the copy from 14:05. Open ${PRODUCT_NAME} to update it.`,
    );
  });
});
