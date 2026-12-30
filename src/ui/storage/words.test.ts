import { describe, expect, it } from "vitest";
import { wordsFor } from "./words";

describe("wordsFor", () => {
  const excel = wordsFor("excel");
  const sheets = wordsFor("google-sheets");

  it("has the texts of excel PRD §8 for a file", () => {
    expect(excel.type).toBe("Excel file");
    expect(excel.trackerDescription).toBe(
      "The Excel file your jobs are kept in.",
    );
    expect(excel.addingJobsDescription).toBe(
      "Saved in the Settings tab of your file, so every browser uses them.",
    );
    expect(excel.boardDescription).toBe(
      "Column order and when a job needs a nudge. Saved in your file.",
    );
    expect(excel.jobSitesDescription).toBe(
      "Saved in your file; Chrome asks for access in each browser.",
    );
    expect(excel.statusesDescription).toContain(
      "from the Categories tab in your file",
    );
    expect(excel.refreshTip).toBe("Reload from file");
    expect(excel.movedConflict("Globex")).toBe(
      "Globex changed in the file. Showing its current status.",
    );
    expect(excel.duplicateCard).toBe(
      "Two rows share this company and title. Edit one of them here or in the file.",
    );
    expect(excel.duplicateInPopup).toBe(
      "Change the company or title to add a different role. To update this one, find it on the board.",
    );
    expect(excel.duplicateOnBoard).toBe(
      "Change the company or title to add a different role. To update this one, close this and open its card.",
    );
    expect(excel.typedNote).toBe("Number or date in the file");
    expect(excel.conflictNote).toBe("Changed in the file.");
    expect(excel.formulaNote).toBe(
      "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
    );
    expect(excel.useThis).toBe("Use this file");
  });

  const all = (w: typeof excel) =>
    Object.values(w)
      .map((v) => (typeof v === "string" ? v : v("Globex")))
      .join("\n");

  it("never calls a file a sheet, or a sheet a file", () => {
    expect(all(excel).replaceAll("Google Sheets", "")).not.toMatch(/sheet/i);
    expect(all(sheets)).not.toMatch(/\bfile\b|excel/i);
  });

  it("speaks of Google Sheets when nothing is connected", () => {
    expect(wordsFor(null)).toBe(sheets);
    expect(wordsFor(undefined)).toBe(sheets);
  });
});
