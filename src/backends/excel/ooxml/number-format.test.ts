import { describe, expect, it } from "vitest";
import { BUILTIN_FORMATS, displayText, isDateFormat } from "./number-format";

const D = 46_097.603_472_222_22; // 2026-03-16 14:29
describe("displayText", () => {
  it.each<[number, string, string]>([
    [1234.5, "General", "1234.5"],
    [0.1 + 0.2, "General", "0.3"],
    [-3, "General", "-3"],
    [1234.5, "0", "1235"],
    [7, "000", "007"],
    [1234567.891, "#,##0.00", "1,234,567.89"],
    [1.005, "0.00", "1.01"],
    [0.5, "#.##", ".5"],
    [12.5, "0.0#", "12.5"],
    [-1234, "#,##0", "-1,234"],
    [0.0725, "0.0%", "7.3%"],
    [0.07, "0%", "7%"],
    [0.1 + 0.2 - 0.3, "0.00", "0.00"],
    [0.1 + 0.2 - 0.3, "0.00%", "0.00%"],
    [1e-7, "#,##0", "0"],
    [1.5e-7, "0.0000000", "0.0000002"],
    [1e15, "#,##0.00", "1,000,000,000,000,000.00"],
    [1e20, "0", "100000000000000000000"],
    [1e19, "0%", "10000000000000000000"],
    [1e22, "0.00", "1e+22"],
    [1500000, "0.0,,", "1.5"],
    [90000, `"$"#,##0`, "$90,000"],
    [90000, `[$€-407]#,##0`, "€90,000"],
    [90000, `#,##0\\ "PLN"`, "90,000 PLN"],
    [90, `£0`, "£90"],
    [-5, "0;(0)", "(5)"],
    [-5, "#,##0 ;[Red](#,##0)", "(5)"],
    [5, "#,##0 ;[Red](#,##0)", "5 "],
    [0, `0;-0;"none"`, "none"],
    [5, "_(* #,##0_)", " 5 "],
    [D, "yyyy-mm-dd", "2026-03-16"],
    [D, "m/d/yyyy", "3/16/2026"],
    [D, "dd.mm.yy", "16.03.26"],
    [D, "d mmm yyyy", "16 Mar 2026"],
    [D, "dddd, mmmm d", "Monday, March 16"],
    [D, "ddd mmmmm", "Mon M"],
    [D, "h:mm AM/PM", "2:29 PM"],
    [D, "hh:mm", "14:29"],
    [D, "yyyy-mm-dd hh:mm:ss", "2026-03-16 14:29:00"],
    [D, "[$-409]d-mmm-yy", "16-Mar-26"],
    [1.5, "[h]:mm", "36:00"],
    [0.5 + 1.5 / 86400, "mm:ss.0", "00:01.5"],
    [1, "yyyy-mm-dd", "1900-01-01"],
  ])("%d as %s is %s", (value, format, text) => {
    expect(displayText(value, format, false)).toBe(text);
  });

  it.each(["# ?/?", "0.00E+00", "[>100]0;0.0", "@", "0 0", "yyyy 0", ""])(
    "shows the plain number for %j",
    (format) => {
      expect(displayText(12.5, format, false)).toBe("12.5");
    },
  );

  it("counts from 1904 when the workbook does", () => {
    expect(displayText(D - 1462, "yyyy-mm-dd", true)).toBe("2026-03-16");
  });

  it("a negative date shows the plain number", () => {
    expect(displayText(-2, "yyyy-mm-dd", false)).toBe("-2");
  });
});

describe("isDateFormat", () => {
  it("knows dates and times from numbers", () => {
    expect(isDateFormat("yyyy-mm-dd")).toBe(true);
    expect(isDateFormat(BUILTIN_FORMATS[14] as string)).toBe(true);
    expect(isDateFormat(`"day" 0`)).toBe(false);
    expect(isDateFormat("[Red]0")).toBe(false);
    expect(isDateFormat("General")).toBe(false);
  });
});
