import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { TrackerErrorInfo } from "@/errors";
import {
  accessText,
  clockOf,
  fileReason,
  fileState,
  isFileTracker,
  problemText,
  trackerWord,
} from "./file-state";

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "excel-file",
    source: { name: "Jobs.xlsx", id: "f1" },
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

function withError(error: TrackerErrorInfo): TrackerSnapshot {
  return snap({ error });
}

/** Local time of the given clock reading, so the test does not depend on the time zone. */
function at(hours: number, minutes: number): number {
  return new Date(2026, 11, 25, hours, minutes).getTime();
}

describe("isFileTracker and trackerWord", () => {
  it("is true only for an Excel snapshot", () => {
    expect(isFileTracker(snap())).toBe(true);
    expect(isFileTracker(snap({ backend: "google-sheets" }))).toBe(false);
    expect(isFileTracker(null)).toBe(false);
  });

  it("says file for Excel and sheet for Google Sheets or no tracker", () => {
    expect(trackerWord(snap())).toBe("file");
    expect(trackerWord(snap({ backend: "google-sheets" }))).toBe("sheet");
    expect(trackerWord(null)).toBe("sheet");
  });
});

describe("fileState", () => {
  it("is ok without a snapshot, for a Google Sheet, and for an Excel snapshot without an error", () => {
    expect(fileState(null)).toBe("ok");
    expect(
      fileState(
        snap({
          backend: "google-sheets",
          error: { code: "FileAccess", message: "x" },
        }),
      ),
    ).toBe("ok");
    expect(fileState(snap())).toBe("ok");
  });

  it("maps FileAccess to access and FileNotHere to notHere", () => {
    expect(
      fileState(withError({ code: "FileAccess", message: "access is needed" })),
    ).toBe("access");
    expect(fileState(withError({ code: "FileNotHere", message: "x" }))).toBe(
      "notHere",
    );
  });

  it("maps NotConfigured to ok", () => {
    expect(fileState(withError({ code: "NotConfigured", message: "x" }))).toBe(
      "ok",
    );
  });

  it.each([
    "FileMissing",
    "FileLocked",
    "FileReadOnly",
    "FileUnreadable",
    "FileProtected",
    "FileUnsupported",
    "Unknown",
  ] as const)("maps %s to problem", (code) => {
    expect(fileState(withError({ code, message: "x" }))).toBe("problem");
  });
});

describe("fileReason", () => {
  it("is the message of a file error", () => {
    expect(
      fileReason(
        withError({
          code: "FileMissing",
          message: "it was moved, renamed or deleted",
        }),
      ),
    ).toBe("it was moved, renamed or deleted");
    expect(
      fileReason(
        withError({
          code: "FileUnsupported",
          message: `it contains macros, which ${PRODUCT_NAME} can't keep safely`,
        }),
      ),
    ).toBe(`it contains macros, which ${PRODUCT_NAME} can't keep safely`);
  });

  it("says the Company and Title columns are missing for SchemaInvalid", () => {
    expect(fileReason(withError({ code: "SchemaInvalid", message: "x" }))).toBe(
      "its Company and Title columns are missing",
    );
  });

  it("falls back to can't be read right now for any other error or none", () => {
    expect(fileReason(withError({ code: "Offline", message: "x" }))).toBe(
      "it can't be read right now",
    );
    expect(fileReason(snap())).toBe("it can't be read right now");
  });
});

describe("clockOf", () => {
  it("is HH:MM in local time, and empty for null", () => {
    expect(clockOf(at(14, 5))).toBe("14:05");
    expect(clockOf(at(9, 30))).toBe("09:30");
    expect(clockOf(null)).toBe("");
  });
});

describe("problemText", () => {
  it("names the file, gives the reason and the time of the copy shown", () => {
    const s = withError({
      code: "FileMissing",
      message: "it was moved, renamed or deleted",
    });
    expect(problemText({ ...s, loadedAt: at(14, 2) })).toBe(
      "Can't use “Jobs.xlsx”: it was moved, renamed or deleted. Showing the copy from 14:02.",
    );
  });

  it("leaves out the copy sentence when no copy was ever read", () => {
    const s = withError({
      code: "FileLocked",
      message: "another program is using it",
    });
    expect(problemText(s)).toBe(
      "Can't use “Jobs.xlsx”: another program is using it.",
    );
  });
});

describe("accessText", () => {
  it("gives the PRD §7.1 notice", () => {
    expect(accessText("Jobs.xlsx", false)).toBe(
      "Allow access to “Jobs.xlsx” to see the latest copy and make changes.",
    );
  });

  it("adds the Allow on every visit advice when Chrome is asking", () => {
    expect(accessText("Jobs.xlsx", true)).toBe(
      "Allow access to “Jobs.xlsx” to see the latest copy and make changes. If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.",
    );
  });
});
