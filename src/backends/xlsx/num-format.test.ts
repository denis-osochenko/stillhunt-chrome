import { describe, expect, it } from "vitest";
import { builtinFormat, formatNumber, isDateFormat } from "./num-format";

describe("num-format builtinFormat", () => {
  it("knows Excel's own ids", () => {
    expect(builtinFormat(0)).toBe("General");
    expect(builtinFormat(4)).toBe("#,##0.00");
    expect(isDateFormat(builtinFormat(14))).toBe(true);
    expect(isDateFormat(builtinFormat(30))).toBe(true);
    expect(isDateFormat(builtinFormat(57))).toBe(true);
    expect(builtinFormat(999)).toBe("General");
  });
});

describe("num-format isDateFormat", () => {
  it.each([
    "yyyy-mm-dd",
    "m/d/yy",
    "[$-409]d-mmm-yy;@",
    "h:mm AM/PM",
    "[h]:mm:ss",
    "[Red]dd.mm.yyyy",
    'dd" de "mmmm',
    "mm:ss.0",
  ])("sees a date in %s", (code) => expect(isDateFormat(code)).toBe(true));

  it.each([
    "General",
    "0.00",
    '#,##0 "days"',
    "[Red]0",
    "[$USD] #,##0",
    '"$"#,##0_);[Red]\\("$"#,##0\\)',
    "0.00E+00",
    "@",
    "\\d0",
    "0_d",
  ])("sees no date in %s", (code) => expect(isDateFormat(code)).toBe(false));
});

describe("num-format formatNumber", () => {
  it.each([
    [1234.5, "General", "1234.5"],
    [0.1 + 0.2, "General", "0.3"],
    [123456789012, "General", "1.23457E+11"],
    [-5, "General", "-5"],
    [1234.5, "0", "1235"],
    [1.005, "0.00", "1.01"],
    [-1.5, "0", "-2"],
    [1234567.891, "#,##0.00", "1,234,567.89"],
    [0.5, "0%", "50%"],
    [0.07, "0.0%", "7.0%"],
    [0.5, "#.##", ".5"],
    [5, "0.##", "5."],
    [5, "000", "005"],
    [85000, "$#,##0", "$85,000"],
    [85000, "[$€-407] #,##0", "€ 85,000"],
    [85000, '#,##0 "EUR"', "85,000 EUR"],
    [85000, "#,##0,K", "85K"],
    [-12, "#,##0_);\\(#,##0\\)", "(12)"],
    [0, '0;-0;"none"', "none"],
    [-0.001, "0.00", "0.00"],
    [0.5, "# ?/?", "0.5"],
    [5, "[>100]0.0;0", "5"],
    [5, "@", "5"],
  ])("shows %d as %s: %s", (value, code, shown) =>
    expect(formatNumber(value, code)).toBe(shown),
  );

  it.each([
    [46011, "yyyy-mm-dd", "2025-12-20"],
    [46011, "d/m/yy", "20/12/25"],
    [46011, "ddd d mmm yyyy", "Sat 20 Dec 2025"],
    [46011, "dddd, mmmm", "Saturday, December"],
    [46011.5625, "yyyy-mm-dd hh:mm", "2025-12-20 13:30"],
    [46011.5625, "h:mm AM/PM", "1:30 PM"],
    [46011.99999999, "yyyy-mm-dd hh:mm:ss", "2025-12-21 00:00:00"],
    [1.25, "[h]:mm", "30:00"],
    [1, "yyyy-mm-dd", "1900-01-01"],
    [-1, "yyyy-mm-dd", "-1"],
  ])("shows date %d as %s: %s", (value, code, shown) =>
    expect(formatNumber(value, code)).toBe(shown),
  );
});
