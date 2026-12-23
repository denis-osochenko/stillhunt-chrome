import { describe, expect, it } from "vitest";
import { formatNumber, isDateFormat } from "./number-format";

describe("isDateFormat", () => {
  it.each(["yyyy-mm-dd", "m/d/yyyy", "h:mm", "[$-409]d-mmm"])("%s", (f) => {
    expect(isDateFormat(f)).toBe(true);
  });
  it.each(["General", "0.00", '#,##0 "days"', "[Red]0"])("not %s", (f) => {
    expect(isDateFormat(f)).toBe(false);
  });
});

describe("formatNumber", () => {
  // 2026-12-23 is serial 46379.
  it.each<[number, string, string]>([
    [46379, "yyyy-mm-dd", "2026-12-23"],
    [46379, "m/d/yy", "12/23/26"],
    [46379, "d mmm yyyy", "23 Dec 2026"],
    [46379.5, "h:mm AM/PM", "12:00 PM"],
    [1234.5, "General", "1234.5"],
    [1234.5, "#,##0.00", "1,234.50"],
    [1234.5, '"$"#,##0', "$1,235"],
    [0.25, "0%", "25%"],
    [-3, "0;(0)", "(3)"],
    [-3, "0.0", "-3.0"],
    [120000, "[$€-407] #,##0", "€ 120,000"],
  ])("%s as %s reads %s", (value, format, expected) => {
    expect(formatNumber(value, format)).toBe(expected);
  });
});
