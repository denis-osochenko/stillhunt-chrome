import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { TrackerErrorCode } from "@/errors";
import { fileState, problemText, trackerNoun } from "./file-state";

const snap = (
  backend: TrackerSnapshot["backend"],
  code?: TrackerErrorCode,
  loadedAt: number | null = null,
) =>
  ({
    backend,
    loadedAt,
    ...(code ? { error: { code, message: "Can't use it." } } : {}),
  }) as TrackerSnapshot;

describe("fileState", () => {
  it.each<[TrackerErrorCode, string]>([
    ["FileAccess", "access"],
    ["FileProblem", "problem"],
    ["NoFile", "notHere"],
  ])("reads %s as %s", (code, state) => {
    expect(fileState(snap("excel", code))).toBe(state);
  });

  it("is nothing for a working file, other errors or a Google Sheet", () => {
    expect(fileState(null)).toBeNull();
    expect(fileState(snap("excel"))).toBeNull();
    expect(fileState(snap("excel", "Unknown"))).toBeNull();
    expect(fileState(snap("google-sheets", "FileProblem"))).toBeNull();
  });

  it("names the tracker and dates the copy shown", () => {
    expect(trackerNoun(snap("excel"))).toBe("file");
    expect(trackerNoun(snap("google-sheets"))).toBe("sheet");
    expect(problemText(snap("excel", "FileProblem"))).toBe("Can't use it.");
    const at = new Date(2026, 11, 23, 14, 2).getTime();
    expect(problemText(snap("excel", "FileProblem", at))).toBe(
      "Can't use it. Showing the copy from 14:02.",
    );
  });
});
