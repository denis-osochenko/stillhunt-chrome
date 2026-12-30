import { describe, expect, it } from "vitest";
import { formatNumber, isDateFormat } from "./number-format";

describe("formatNumber", () => {
  it.each([
    [46372, "yyyy-mm-dd", "2026-12-16"],
    [46372, "General", "46372"],
    [0.1 + 0.2, "General", "0.3"],
    [46372, "d mmm yyyy", "16 Dec 2026"],
    [46372, 'dddd, mmmm d" th"', "Wednesday, December 16 th"],
    [46372.5625, "yyyy-mm-dd h:mm AM/PM", "2026-12-16 1:30 PM"],
    [46372.5625, "[$-409]dd/mm/yy hh:mm;@", "16/12/26 13:30"],
    [0.0104166667, "mm:ss", "15:00"],
    [1.5, "[h]:mm:ss", "36:00:00"],
    [1234.5, "#,##0.00", "1,234.50"],
    [1234567, "#,##0", "1,234,567"],
    [120000, '"$"#,##0', "$120,000"],
    [120000, "[$€-407] #,##0", "€ 120,000"],
    [120000, "#,##0\\ [$zł]", "120,000 zł"],
    [120500, "0.0,\\k", "120.5k"],
    [0.256, "0%", "26%"],
    [0.256, "0.0%", "25.6%"],
    [-5, "0;(0)", "(5)"],
    [-5, "0.0", "-5.0"],
    [0, '0;-0;"none"', "none"],
    [7, "000", "007"],
    [2.5, "0.##", "2.5"],
    [12345, "0.00E+00", "1.23E+04"],
    [5, "@", "5"],
    [0.5, "# ?/?", "0.5"],
    [-3, "yyyy-mm-dd", "-3"],
  ])("%s as %s is %s", (value, code, text) => {
    expect(formatNumber(value, code)).toBe(text);
  });
});

describe("isDateFormat", () => {
  it("tells dates from times, numbers and quoted letters", () => {
    expect(isDateFormat("dd/mm/yyyy")).toBe(true);
    expect(isDateFormat("[$-F800]dddd, mmmm dd")).toBe(true);
    expect(isDateFormat("General")).toBe(false);
    expect(isDateFormat('0" days"')).toBe(false);
    expect(isDateFormat("[Red]0")).toBe(false);
  });
});
