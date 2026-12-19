import { describe, expect, it } from "vitest";
import { dateText, footerText } from "./panel-text";

describe("panel-logic", () => {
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
