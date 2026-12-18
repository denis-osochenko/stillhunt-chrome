import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "../service/snapshot";
import { rowUrl } from "./sheet-url";

const base = {
  backend: "google-sheets",
  source: { name: "T", id: "a/b" },
} as TrackerSnapshot;

describe("rowUrl", () => {
  it("links to the row with gid and range when mainTabId is known", () => {
    expect(rowUrl({ ...base, mainTabId: 0 }, 5)).toBe(
      "https://docs.google.com/spreadsheets/d/a%2Fb/edit#gid=0&range=5:5",
    );
  });
  it("is the plain sheet link without mainTabId", () => {
    expect(rowUrl(base, 5)).toBe(
      "https://docs.google.com/spreadsheets/d/a%2Fb/edit",
    );
  });
  it("is the plain sheet link for a card not yet inserted (row 0)", () => {
    expect(rowUrl({ ...base, mainTabId: 0 }, 0)).toBe(
      "https://docs.google.com/spreadsheets/d/a%2Fb/edit",
    );
  });
  it("is null when the sheet link is null", () => {
    expect(rowUrl({ ...base, source: null }, 5)).toBeNull();
    expect(rowUrl({ ...base, backend: null }, 5)).toBeNull();
    expect(
      rowUrl({ ...base, error: { code: "AuthExpired", message: "x" } }, 5),
    ).toBeNull();
  });
});
