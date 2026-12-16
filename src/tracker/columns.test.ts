import { describe, expect, it } from "vitest";
import { mapHeader, REQUIRED_COLUMNS, STANDARD_COLUMNS } from "./columns";

describe("mapHeader inner spaces", () => {
  it("maps a header with doubled spaces to its standard column", () => {
    const r = mapHeader(["Added  on", "Updated\u00A0 on"]);
    expect(r.columns["Added on"]).toBe(0);
    expect(r.columns["Updated on"]).toBe(1);
    expect(r.extraHeaders).toEqual([]);
  });
});

describe("mapHeader", () => {
  it("maps trimmed, case-insensitive, first wins", () => {
    const r = mapHeader([
      "Notes",
      " company ",
      "TITLE",
      "My col",
      "Status",
      "",
      "Company",
    ]);
    expect(r.columns).toEqual({ Notes: 0, Company: 1, Title: 2, Status: 4 });
    expect(r.extraHeaders).toEqual(["My col"]);
    expect(r.missing).toContain("Link");
    expect(r.missing).not.toContain("Notes");
  });
  it("handles numbers and null", () => {
    const r = mapHeader([null, 2024, "Company"]);
    expect(r.columns).toEqual({ Company: 2 });
    expect(r.extraHeaders).toEqual(["2024"]);
  });
  it("standard columns have no LinkedIn", () => {
    expect(STANDARD_COLUMNS).toEqual([
      "Company",
      "Title",
      "Link",
      "Status",
      "Added on",
      "Updated on",
      "Salary",
      "Notes",
    ]);
    expect(REQUIRED_COLUMNS).toEqual(["Company", "Title", "Status"]);
  });
});
