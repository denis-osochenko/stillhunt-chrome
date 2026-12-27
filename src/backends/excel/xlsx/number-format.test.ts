import { describe, expect, it } from "vitest";

import { builtinFormat, formatNumber, isDateFormat } from "./number-format";

describe("builtinFormat", () => {
  it("maps built-in ids to their codes", () => {
    expect(builtinFormat(14)).toBe("m/d/yyyy");
    expect(builtinFormat(3)).toBe("#,##0");
    expect(builtinFormat(0)).toBe("General");
    expect(builtinFormat(49)).toBe("@");
  });

  it("falls back to General for unknown ids", () => {
    expect(builtinFormat(999)).toBe("General");
  });
});

describe("isDateFormat", () => {
  it.each([
    ["yyyy-mm-dd", true],
    ["[h]:mm", true],
    ["[hh]", true],
    ["d-mmm-yy", true],
    ["h:mm:ss AM/PM", true],
    ["General", false],
    ["[Red]General", false],
    ["0.00", false],
    ['#,##0 "days"', false],
    ["[Red]0", false],
    ["\\d0", false],
    ["", false],
  ] as const)("%s -> %s", (code, expected) => {
    expect(isDateFormat(code)).toBe(expected);
  });
});

describe("formatNumber", () => {
  it.each([
    [1234.5, "General", "1234.5"],
    [0.1 + 0.2, "General", "0.3"],
    [90000, "#,##0", "90,000"],
    [90000, '"$"#,##0', "$90,000"],
    [90000, "[$€-407] #,##0", "€ 90,000"],
    [-1234.5, "#,##0.00", "-1,234.50"],
    [-5, "#,##0;(#,##0)", "(5)"],
    [-5, "0;[Red]\\-0", "-5"],
    [0, '0;-0;"none"', "none"],
    [0.256, "0%", "26%"],
    [0.256, "0.0%", "25.6%"],
    [1.005, "0.00", "1.01"],
    [5, "000", "005"],
    [1500000, '0.0,,"M"', "1.5M"],
    [12.5, "0.##", "12.5"],
    [12, "0.##", "12."],
    [1234.5, "0.00E+00", "1.23E+03"],
    [46000, "yyyy-mm-dd", "2025-12-09"],
    [46000, "m/d/yyyy", "12/9/2025"],
    [46000, "d mmm yyyy", "9 Dec 2025"],
    [46000, "dddd", "Tuesday"],
    [46000.75, "h:mm AM/PM", "6:00 PM"],
    [46000.5104166667, "yyyy-mm-dd hh:mm", "2025-12-09 12:15"],
    [1.5, "[h]:mm", "36:00"],
    [0.999999, "h:mm", "0:00"],
    [0, "yyyy-mm-dd", "1899-12-30"],
    [3, '#,##0 "days"', "3 days"],
    [500, "#,##0 [$UAH]", "500 UAH"],
    [500, "[$CHF-807] 0", "CHF 500"],
    [500, "[$-409]0", "500"],
    [0.0625, "[mm]:ss", "90:00"],
    [0.0625, "[s]", "5400"],
    [1e-9, "0.00", "0.00"],
    [
      0,
      '_-* #,##0.00\\ "€"_-;-* #,##0.00\\ "€"_-;_-* "-"??\\ "€"_-;_-@_-',
      " -   € ",
    ],
    [
      -1234.5,
      '_-* #,##0.00\\ "€"_-;-* #,##0.00\\ "€"_-;_-* "-"??\\ "€"_-',
      "-1,234.50 € ",
    ],
    [
      1234.5,
      '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)',
      " $1,234.50 ",
    ],
    [0, "#", ""],
    [0.5, "#.##", ".5"],
    [0.5, "?0.0?", " 0.5 "],
    [5, "0,000", "0,005"],
    [1234567, "#,##0", "1,234,567"],
    [5551234567, "(000) 000-0000", "(555) 123-4567"],
    [123456789, "000-00-0000", "123-45-6789"],
    [21000001, "00000-0000", "02100-0001"],
    [5551234567, "[<=9999999]###-####;(###) ###-####", "(555) 123-4567"],
    [5551234, "[<=9999999]###-####;(###) ###-####", "555-1234"],
    [-5, "[>100]0.0;0", "-5"],
    [0.00012, "0.00E+00", "1.20E-04"],
    [1234, "0.00E-00", "1.23E03"],
    [12345, "##0.0E+0", "12.3E+3"],
    [96000, "0E+0", "1E+5"],
    [0, "0.0E+0", "0.0E+0"],
    [5, "[Red]General", "5"],
    [5, 'General" pcs"', "5 pcs"],
    [-5, 'General" pcs"', "-5 pcs"],
    [5, "0 pa", "5 pa"],
    [0, "0;-0;;@", ""],
    [5, ";;;", ""],
    [5, '0" km/h"', "5 km/h"],
    [0.5, "# ?/?", "0.5"],
    [5, '@" kg"', "5"],
    [0.5000057, "hh:mm:ss.000", "12:00:00.492"],
    [1.5000057, "[h]:mm:ss.00", "36:00:00.49"],
    [46000, "dd/mm/yyyy;@", "09/12/2025"],
    [
      46000,
      "[$-F800]dddd\\,\\ mmmm\\ dd\\,\\ yyyy",
      "Tuesday, December 09, 2025",
    ],
    [46000, "yyyy\\-mm\\-dd", "2025-12-09"],
    [46000, "mmmmm yy", "D 25"],
    [46000.99, "yyyy-mm-dd", "2025-12-09"],
    [-1, "yyyy-mm-dd", "-1"],
    [1e10, "yyyy-mm-dd", "10000000000"],
    [1234.5, "#,##0.00\\ [$₽-419]", "1,234.50 ₽"],
    [5, `0.${"0".repeat(101)}`, "5"],
    [1e22, "0", "1e+22"],
  ] as const)("%s with %s -> %s", (value, code, expected) => {
    expect(formatNumber(value, code)).toBe(expected);
  });

  it("uses the 1904 epoch when date1904 is true", () => {
    expect(formatNumber(0, "yyyy-mm-dd", true)).toBe("1904-01-01");
    expect(formatNumber(44538, "d mmm yyyy", true)).toBe("9 Dec 2025");
  });

  it("shows text as-is for NaN and infinities", () => {
    expect(formatNumber(NaN, "General")).toBe("NaN");
    expect(formatNumber(Number.POSITIVE_INFINITY, "#,##0")).toBe("Infinity");
    expect(formatNumber(Number.NEGATIVE_INFINITY, "0")).toBe("-Infinity");
  });

  it("never throws on odd codes", () => {
    for (const code of ["", ";;;", "[", '"', "\\", "*", "_", "E+", "."])
      expect(() => formatNumber(1234.5, code)).not.toThrow();
  });
});
