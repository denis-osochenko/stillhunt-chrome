import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { rowUrl, sheetUrl } from "./sheet-url";
import { sheetUrlOf } from "@/ui/storage/google-sheets/link";

const base = {
  backend: "google-sheets",
  source: { name: "T", id: "a/b" },
} as TrackerSnapshot;

describe("sheetUrlOf", () => {
  it("encodes an id that contains a slash", () => {
    expect(sheetUrlOf("a/b")).toBe(
      "https://docs.google.com/spreadsheets/d/a%2Fb/edit",
    );
  });
});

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
