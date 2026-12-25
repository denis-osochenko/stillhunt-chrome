import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { clockTime, fileNotice, isFile, trackerWord } from "./tracker-words";

const AT = Date.UTC(2026, 11, 22, 14, 5);
const snap = (error?: TrackerSnapshot["error"]) =>
  ({
    backend: "excel",
    source: { id: "f", name: "Jobs.xlsx" },
    loadedAt: AT,
    ...(error ? { error } : {}),
  }) as TrackerSnapshot;

describe("trackerWord", () => {
  it("is file for Excel and sheet for Google Sheets or no tracker", () => {
    expect(trackerWord({ backend: "excel" })).toBe("file");
    expect(trackerWord({ backend: "google-sheets" })).toBe("sheet");
    expect(trackerWord(null)).toBe("sheet");
    expect(isFile({ backend: "excel" })).toBe(true);
    expect(isFile(null)).toBe(false);
  });
});

describe("clockTime", () => {
  it("pads hours and minutes; no time is empty", () => {
    expect(clockTime(Date.UTC(2026, 0, 1, 9, 7))).toBe("09:07");
    expect(clockTime(null)).toBe("");
  });
});

describe("fileNotice", () => {
  it("offers Allow when access was withdrawn, with the advice once Chrome asks", () => {
    const s = snap({ code: "AccessNeeded", message: "m" });
    const text =
      "Allow access to “Jobs.xlsx” to see the latest copy and make changes.";
    expect(fileNotice(s)).toEqual({ kind: "access", text, action: "Allow" });
    expect(fileNotice(s, true)?.text).toBe(
      `${text} If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.`,
    );
  });

  it("says what to do when Chrome did not give access", () => {
    const s = snap({ code: "AccessNeeded", message: "m" });
    expect(fileNotice(s, false, true)?.text).toBe(
      "Allow access to “Jobs.xlsx” to see the latest copy and make changes. Chrome didn't give access. Try again, or open the file anew with Switch tracker in Settings.",
    );
  });

  it("gives the reason and the copy's time for any other problem", () => {
    const e = { code: "FileProblem", message: "Can't use “Jobs.xlsx”: x." };
    expect(fileNotice(snap(e as never))).toEqual({
      kind: "problem",
      text: "Can't use “Jobs.xlsx”: x. Showing the copy from 14:05.",
      action: "Set up again",
    });
    expect(fileNotice({ ...snap(e as never), loadedAt: null })?.text).toBe(
      "Can't use “Jobs.xlsx”: x.",
    );
  });

  it("is null for a healthy tracker and for other errors", () => {
    expect(fileNotice(null)).toBeNull();
    expect(fileNotice(snap())).toBeNull();
    expect(fileNotice(snap({ code: "Offline", message: "" }))).toBeNull();
  });
});
