import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { clock, fileNotice, wordsFor } from "./tracker-words";

const snap = (over: Partial<TrackerSnapshot>): TrackerSnapshot =>
  ({ backend: "excel", loadedAt: null, ...over }) as TrackerSnapshot;

describe("wordsFor", () => {
  it("says file for Excel and sheet otherwise", () => {
    expect(wordsFor(snap({})).refresh).toBe("Reload from file");
    expect(wordsFor(snap({ backend: "google-sheets" })).refresh).toBe(
      "Reload from sheet",
    );
    expect(wordsFor(null).typedNote).toBe("Number or date in the sheet");
  });
});

describe("fileNotice", () => {
  it("is null for Google Sheets and for a file without an error", () => {
    const error = { code: "Offline" as const, message: "m" };
    expect(fileNotice(null)).toBeNull();
    expect(fileNotice(snap({}))).toBeNull();
    expect(fileNotice(snap({ backend: "google-sheets", error }))).toBeNull();
  });

  it("leaves the copy's time out before the first load", () => {
    const error = { code: "FileNotHere" as const, message: "Open it." };
    expect(fileNotice(snap({ error }))).toEqual({
      kind: "fileProblem",
      text: "Open it.",
      action: "Set up again",
    });
    const at = new Date(2026, 0, 1, 9, 5).getTime();
    expect(clock(at)).toBe("09:05");
  });

  it("does not show an unexpected error's raw text", () => {
    const error = { code: "Unknown" as const, message: "TypeError: x" };
    expect(fileNotice(snap({ error }))?.text).toBe(
      "Something went wrong. Try again.",
    );
  });
});
