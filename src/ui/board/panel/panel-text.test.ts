import { describe, expect, it } from "vitest";
import { dateText, footerText, panelNotes } from "./panel-text";

describe("dateText", () => {
  it("formats dates", () => {
    expect(dateText("2026-11-30")).toBe("30 Nov 2026");
  });
});

describe("footerText", () => {
  it("shows the failure first, whatever else is in flight", () => {
    expect(footerText("Can't reach Google Sheets.", false, null)).toBe(
      "Can't reach Google Sheets.",
    );
    expect(footerText("Can't reach Google Sheets.", true, "saving")).toBe(
      "Can't reach Google Sheets.",
    );
  });

  it("shows Saving… while a write is in flight", () => {
    expect(footerText(null, true, null)).toBe("Saving…");
    expect(footerText(null, false, "saving")).toBe("Saving…");
  });

  it("shows Waiting to save for a queued retry", () => {
    expect(footerText(null, false, "waiting")).toBe("Waiting to save");
  });

  it("shows Saved when nothing is in flight", () => {
    expect(footerText(null, false, null)).toBe("Saved");
  });
});

describe("panelNotes (PRD §8.2)", () => {
  const file = {
    backend: "excel-file",
    source: { name: "Jobs.xlsx", id: "f1" },
  } as never;
  const sheet = {
    backend: "google-sheets",
    source: { name: "Jobs", id: "s1" },
  } as never;

  it("keeps the Google Sheets notes", () => {
    expect(panelNotes(sheet)).toEqual({
      formula: "Formula in the sheet",
      typed: "Number or date in the sheet",
      conflict: "Changed in the sheet.",
    });
    expect(panelNotes(null)).toEqual(panelNotes(sheet));
  });

  it("says file for an Excel tracker, and the formula note names Excel and Sheets", () => {
    expect(panelNotes(file)).toEqual({
      formula:
        "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
      typed: "Number or date in the file",
      conflict: "Changed in the file.",
    });
  });
});
