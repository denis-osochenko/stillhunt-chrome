import { describe, expect, it } from "vitest";
import { duplicateHint } from "./types";

describe("duplicateHint", () => {
  it("names the sheet for Google Sheets, in the popup and on the board", () => {
    const text =
      "Change the company or title to add a different role. To update this one, edit its row in the sheet.";
    expect(duplicateHint("popup", "sheet")).toBe(text);
    expect(duplicateHint("board", "sheet")).toBe(text);
  });

  it("points to the board for an Excel file in the popup", () => {
    expect(duplicateHint("popup", "file")).toBe(
      "Change the company or title to add a different role. To update this one, find it on the board.",
    );
  });

  it("points to the card for an Excel file on the board", () => {
    expect(duplicateHint("board", "file")).toBe(
      "Change the company or title to add a different role. To update this one, close this and open its card.",
    );
  });
});
