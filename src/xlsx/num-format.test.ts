import { describe, expect, it } from "vitest";
import { formatNumber, isDateFormat } from "./num-format";

/** 2026-03-05 14:07:09 as a serial number. */
const AT = 46086 + (14 * 3600 + 7 * 60 + 9) / 86400;

describe("formatNumber", () => {
  it.each([
    [1234.5, "General", "1234.5"],
    [0.1 + 0.2, "General", "0.3"],
    [5, "@", "5"],
    [1234.5, "0.00", "1234.50"],
    [1234567.891, "#,##0", "1,234,568"],
    [-1234.5, "#,##0.00", "-1,234.50"],
    [-5, "#,##0 ;(#,##0)", "(5)"],
    [0, '0;-0;"none"', "0"],
    [0.256, "0%", "26%"],
    [0.256, "0.00%", "25.60%"],
    [1234, "$#,##0", "$1,234"],
    [1234, '"$"#,##0', "$1,234"],
    [1234, "[$€-407] #,##0", "€ 1,234"],
    [1234, '#,##0\\ "kr"', "1,234 kr"],
    [5, "000", "005"],
    [1.5, "0.0#", "1.5"],
    [1234.5, "0.00E+00", "1234.5"],
    [0.5, "# ?/?", "0.5"],
    [7, '0" - "0', "7"],
  ])("%s as %s shows %s", (value, code, shown) => {
    expect(formatNumber(value, code)).toBe(shown);
  });

  it.each([
    ["dd/mm/yyyy", "05/03/2026"],
    ["yyyy-mm-dd", "2026-03-05"],
    ["d-mmm-yy", "5-Mar-26"],
    ["mmmm d, yyyy", "March 5, 2026"],
    ["dddd\\, d", "Thursday, 5"],
    ["h:mm AM/PM", "2:07 PM"],
    ["hh:mm:ss", "14:07:09"],
    ["[$-409]m/d/yy h:mm;@", "3/5/26 14:07"],
  ])("a date as %s shows %s", (code, shown) => {
    expect(formatNumber(AT, code)).toBe(shown);
    expect(isDateFormat(code)).toBe(true);
  });

  it("counts from 1904 when the workbook does", () => {
    expect(formatNumber(46086 - 1462, "yyyy-mm-dd", true)).toBe("2026-03-05");
  });

  it("does not take a number format for a date", () => {
    for (const code of ["General", "0.00", '"days" 0', "[Red]0"])
      expect(isDateFormat(code)).toBe(false);
  });
});
