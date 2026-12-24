import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { EXCEL_NOTES } from "./excel-notes";

describe("EXCEL_NOTES", () => {
  it("holds the three §4.5 notes, verbatim", () => {
    expect(EXCEL_NOTES).toEqual([
      'Chrome may ask for access to this file again. If it offers "Allow on every visit", choose it.',
      `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
      "On another computer, wait for your cloud storage to finish syncing, then open the same file there.",
    ]);
  });
});
