import { describe, expect, it } from "vitest";
import { builtInFormat, isDateFormat, shownText } from "./number-format";

describe("number formats", () => {
  it.each([
    [1234.5, "General", "1234.5"],
    [0.1 + 0.2, "General", "0.3"],
    [1234.567, "0", "1235"],
    [1234.5, "0.00", "1234.50"],
    [1234567, "#,##0", "1,234,567"],
    [-1234.5, "#,##0.00", "-1,234.50"],
    [0.256, "0%", "26%"],
    [0.256, "0.00%", "25.60%"],
    [120000, '"$"#,##0', "$120,000"],
    [120000, "$#,##0", "$120,000"],
    [120000, "[$€-407] #,##0", "€ 120,000"],
    [120, '#,##0 "USD"', "120 USD"],
    [120000, '#,##0,"k"', "120k"],
    [-5, '0;(0);"-"', "(5)"],
    [0, '0;(0);"-"', null],
    [1.5, "0.0#", "1.5"],
    [46022, "yyyy-mm-dd", "2025-12-31"],
    [46022, "m/d/yyyy", "12/31/2025"],
    [46022, "d mmmm yy", "31 December 25"],
    [46022, "ddd, mmm d", "Wed, Dec 31"],
    [46022.5625, "h:mm AM/PM", "1:30 PM"],
    [46022.5625, "yyyy-mm-dd hh:mm:ss", "2025-12-31 13:30:00"],
    [1.5, "[h]:mm", "36:00"],
    [1234.5, "0.00E+00", "1234.5"],
    [1234.5, "# ?/?", "1234.5"],
  ] as const)("shows %s as %s", (value, format, expected) => {
    // A format of literals only is outside the list and shows the raw value.
    expect(shownText(value, format)).toBe(expected ?? "0");
  });

  it("shows booleans as words", () => {
    expect([shownText(true, "0"), shownText(false, "General")]).toEqual([
      "TRUE",
      "FALSE",
    ]);
  });

  it("knows date formats and the built-in ids", () => {
    expect(isDateFormat(builtInFormat(14))).toBe(true);
    expect(isDateFormat(builtInFormat(30))).toBe(true);
    expect(isDateFormat('#,##0 "days"')).toBe(false);
    expect(isDateFormat("[Red]0")).toBe(false);
    expect(builtInFormat(999)).toBe("General");
  });
});
