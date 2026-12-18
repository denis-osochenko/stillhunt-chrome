import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "../../service/snapshot";
import { sheetUrl } from "./sheet-url";

const base = {
  backend: "google-sheets",
  source: { name: "T", id: "a/b" },
} as TrackerSnapshot;

describe("sheetUrl", () => {
  it("links to the sheet, id encoded", () => {
    expect(sheetUrl(base)).toBe(
      "https://docs.google.com/spreadsheets/d/a%2Fb/edit",
    );
  });
  it("is null without a sheet or when signed out", () => {
    expect(sheetUrl({ ...base, source: null })).toBeNull();
    expect(sheetUrl({ ...base, backend: null })).toBeNull();
    expect(
      sheetUrl({ ...base, error: { code: "AuthExpired", message: "x" } }),
    ).toBeNull();
  });
});
