import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { loadProblemOf } from "./headings";
import type { Result } from "./types";

function result(over: Partial<TrackerSnapshot>): Result {
  const snapshot: TrackerSnapshot = {
    backend: "excel-file",
    source: { name: "Jobs.xlsx", id: "f1" },
    schema: null,
    rows: [],
    unknownLabels: [],
    loadedAt: new Date(2026, 11, 25, 14, 2).getTime(),
    stale: true,
    pendingWrites: 0,
    readOnly: true,
    ...over,
  };
  return { snapshot, folderMoveFailed: false };
}

describe("loadProblemOf (PRD §7.2, §7.1)", () => {
  it("an Excel file problem gives the file notice with the copy's time", () => {
    const r = result({
      error: {
        code: "FileMissing",
        message: "it was moved, renamed or deleted",
      },
    });
    expect(loadProblemOf(r)).toBe(
      "Can't use “Jobs.xlsx”: it was moved, renamed or deleted. Showing the copy from 14:02.",
    );
  });

  it("an Excel file without access gives the access notice, without the advice", () => {
    const r = result({ error: { code: "FileAccess", message: "no access" } });
    expect(loadProblemOf(r)).toBe(
      "Allow access to “Jobs.xlsx” to see the latest copy and make changes.",
    );
  });

  it("a Google Sheet keeps its own error text", () => {
    const r = result({
      backend: "google-sheets",
      source: { name: "Mine", id: "s1" },
      error: { code: "Conflict", message: "The sheet changed." },
    });
    expect(loadProblemOf(r)).toBe("The sheet changed.");
  });

  it("a stale copy with no error says the tracker could not be loaded", () => {
    expect(loadProblemOf(result({ error: undefined }))).toBe(
      "The tracker could not be loaded.",
    );
  });

  it("a loaded tracker has no problem", () => {
    expect(loadProblemOf(result({ stale: false, readOnly: false }))).toBeNull();
    expect(loadProblemOf(null)).toBeNull();
  });
});
