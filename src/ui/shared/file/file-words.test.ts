import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { isFile, words } from "./file-words";

const snap = (backend: TrackerSnapshot["backend"]) =>
  ({ backend }) as TrackerSnapshot;

describe("file words", () => {
  it("says sheet for a Sheet, and for no tracker", () => {
    for (const s of [snap("google-sheets"), null]) {
      expect(isFile(s)).toBe(false);
      expect(words(s).tracker).toBe("The Google Sheet your jobs are kept in.");
      expect(words(s).reload).toBe("Reload from sheet");
      expect(words(s).conflict("Globex")).toBe(
        "Globex changed in the sheet. Showing its current status.",
      );
    }
  });

  it("says file for a file", () => {
    const w = words(snap("excel-file"));
    expect(w.tracker).toBe("The Excel file your jobs are kept in.");
    expect(w.addingJobs).toBe(
      "Saved in the Settings tab of your file, so every browser uses them.",
    );
    expect(w.conflict("Globex")).toBe(
      "Globex changed in the file. Showing its current status.",
    );
    expect(w.conflictNote).toBe("Changed in the file.");
    // "Google Sheets" stays where it is one of the programs that calculate.
    for (const [key, text] of Object.entries(w))
      if (typeof text === "string" && key !== "formulaNote")
        expect(text).not.toMatch(/sheet/i);
  });
});
