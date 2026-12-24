import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { clock, fileNotice, notHereText } from "./file-notice";

const at = new Date(2026, 11, 22, 14, 2).getTime();
const snap = (
  code: "FileAccess" | "FileProblem" | "FileNotHere" | "Offline" | null,
  loadedAt: number | null = at,
): TrackerSnapshot =>
  ({
    source: { id: "a", name: "Job tracker.xlsx" },
    loadedAt,
    ...(code
      ? {
          error: {
            code,
            message:
              "Can't use “Job tracker.xlsx”: another program is using it",
          },
        }
      : {}),
  }) as TrackerSnapshot;

describe("file notices", () => {
  it("asks for access", () => {
    expect(fileNotice(snap("FileAccess"))).toEqual({
      kind: "access",
      role: "status",
      text: "Allow access to “Job tracker.xlsx” to see the latest copy and make changes.",
      action: "Allow",
    });
  });

  it("says why a file can't be used and how old the copy is", () => {
    expect(fileNotice(snap("FileProblem"))).toEqual({
      kind: "problem",
      role: "alert",
      text: "Can't use “Job tracker.xlsx”: another program is using it. Showing the copy from 14:02.",
      action: "Set up again",
    });
    expect(fileNotice(snap("FileProblem", null))?.text).toBe(
      "Can't use “Job tracker.xlsx”: another program is using it.",
    );
  });

  it("has nothing to say otherwise", () => {
    for (const s of [snap(null), snap("Offline"), snap("FileNotHere"), null])
      expect(fileNotice(s)).toBeNull();
  });

  it("names the file another computer has to open", () => {
    expect(notHereText("a.xlsx")).toBe(
      "Your tracker is the Excel file “a.xlsx”. Open it on this computer.",
    );
    expect(clock(null)).toBe("");
  });
});
