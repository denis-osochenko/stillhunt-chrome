import { describe, expect, it } from "vitest";
import { builtinFormat, formatNumber, isDateFormat } from "./number-format";

describe("formatNumber: brief examples", () => {
  it.each([
    [46371, "yyyy-mm-dd", "2026-12-15"],
    [46371.5, "m/d/yy h:mm", "12/15/26 12:00"],
    [0.256, "0.0%", "25.6%"],
    [-1234.5, "#,##0.00;(#,##0.00)", "(1,234.50)"],
    [95000, "[$€-407] #,##0", "€ 95,000"],
    [1.5, "[h]:mm", "36:00"],
    [5, '0" days"', "5 days"],
    [1234567, '0.0,,"M"', "1.2M"],
  ])("%s with %j gives %j", (value, code, text) => {
    expect(formatNumber(value, code)).toBe(text);
  });
});

describe("formatNumber: General", () => {
  it.each([
    [0.1 + 0.2, "General", "0.3"],
    [12345678901, "General", "12345678901"],
    [1.5, "General", "1.5"],
    [-7, "General", "-7"],
    [1e11, "General", "1E+11"],
    [0.00001, "General", "1E-05"],
  ])("%s gives %j", (value, code, text) => {
    expect(formatNumber(value, code)).toBe(text);
  });
});

describe("formatNumber: digits, rounding and sections", () => {
  it("rounds half away from zero on the decimal text", () => {
    expect(formatNumber(1.005, "0.00")).toBe("1.01");
    expect(formatNumber(2.5, "0")).toBe("3");
    expect(formatNumber(-2.5, "0")).toBe("-3");
  });

  it("pads with zeros, keeps optional digits only when significant", () => {
    expect(formatNumber(1.5, "0.00")).toBe("1.50");
    expect(formatNumber(1.5, "#.##")).toBe("1.5");
    expect(formatNumber(1, "#.##")).toBe("1.");
    expect(formatNumber(0, "#")).toBe("");
    expect(formatNumber(1.5, "0.0?")).toBe("1.5 ");
    expect(formatNumber(1234567, "#,##0")).toBe("1,234,567");
  });

  it("shows a negative with a minus sign when there is one section", () => {
    expect(formatNumber(-5, "0")).toBe("-5");
    expect(formatNumber(-5, "$#,##0")).toBe("-$5");
  });

  it("drops the sign in the negative section", () => {
    expect(formatNumber(-5, "0;[Red]0")).toBe("5");
  });

  it("uses the zero section for zero", () => {
    expect(formatNumber(0, '0;-0;"zero"')).toBe("zero");
    expect(formatNumber(3, '0;-0;"zero"')).toBe("3");
  });

  it("scales by percent and by thousands", () => {
    expect(formatNumber(0.5, "0%")).toBe("50%");
    expect(formatNumber(0.256, "0.0%")).toBe("25.6%");
    expect(formatNumber(1234567, "0,")).toBe("1235");
  });

  it("formats scientific notation", () => {
    expect(formatNumber(12345, "0.00E+00")).toBe("1.23E+04");
    expect(formatNumber(0.5, "0.00E+00")).toBe("5.00E-01");
  });

  it("keeps quoted text, escapes, underscores and drops star fills", () => {
    expect(formatNumber(5, '0" pcs"')).toBe("5 pcs");
    expect(formatNumber(5, "0\\x")).toBe("5x");
    expect(formatNumber(5, "_(0_)")).toBe(" 5 ");
    expect(formatNumber(5, "*-0")).toBe("5");
  });

  it("keeps colour-free currency text and drops colour names", () => {
    expect(formatNumber(5, "[Red]0")).toBe("5");
    expect(formatNumber(5, "[Color10]0")).toBe("5");
    expect(formatNumber(5, "[Color 10]0")).toBe("5");
    expect(formatNumber(5, "[$$-409]0")).toBe("$5");
  });
});

describe("formatNumber: dates and times", () => {
  it("uses the 1900 system with Excel's fake 29 February", () => {
    expect(formatNumber(1, "yyyy-mm-dd")).toBe("1900-01-01");
    expect(formatNumber(59, "yyyy-mm-dd")).toBe("1900-02-28");
    expect(formatNumber(60, "yyyy-mm-dd")).toBe("1900-02-29");
    expect(formatNumber(61, "yyyy-mm-dd")).toBe("1900-03-01");
  });

  it("uses the 1904 system when asked", () => {
    expect(formatNumber(0, "yyyy-mm-dd", true)).toBe("1904-01-01");
    expect(formatNumber(1461, "yyyy-mm-dd", true)).toBe("1908-01-01");
  });

  it("writes names and two-digit years", () => {
    expect(formatNumber(46371, "dddd, mmmm d, yyyy")).toBe(
      "Tuesday, December 15, 2026",
    );
    expect(formatNumber(46371, "ddd mmm yy")).toBe("Tue Dec 26");
  });

  it("reads m as minutes next to hours or seconds", () => {
    expect(formatNumber(0.75, "h:mm AM/PM")).toBe("6:00 PM");
    expect(formatNumber(0.5, "hh:mm:ss")).toBe("12:00:00");
    expect(formatNumber(0.5 + 0.001 / 86400, "hh:mm:ss.000")).toBe(
      "12:00:00.001",
    );
  });

  it("shows elapsed time in brackets", () => {
    expect(formatNumber(1.5, "[mm]:ss")).toBe("2160:00");
  });
});

describe("formatNumber: fallback to General", () => {
  it.each([
    ["# ?/?", 1.5, "1.5"],
    ["# ??/??", 1.5, "1.5"],
    ["@", 2, "2"],
    ["[>100]0", 1, "1"],
    ["", 3, "3"],
  ])("code %j with %s gives General text %j", (code, value, text) => {
    expect(formatNumber(value, code)).toBe(text);
  });
});

describe("isDateFormat", () => {
  it.each([
    ['0" days"', false],
    ["0.0%", false],
    ["General", false],
    ["[$-409]d-mmm", true],
    ["h:mm", true],
    ["[h]:mm", true],
  ])("%j is a date: %s", (code, expected) => {
    expect(isDateFormat(code)).toBe(expected);
  });
});

describe("built-in dates as Excel shows them", () => {
  it("uses four-digit years in en-US", () => {
    expect(formatNumber(46371, builtinFormat(14))).toBe("12/15/2026");
    expect(formatNumber(46371.5, builtinFormat(22))).toBe("12/15/2026 12:00");
  });
});

describe("builtinFormat", () => {
  it.each([
    [0, "General"],
    [2, "0.00"],
    [9, "0%"],
    [14, "m/d/yyyy"],
    [22, "m/d/yyyy h:mm"],
    [39, "#,##0.00;(#,##0.00)"],
    [46, "[h]:mm:ss"],
    [49, "@"],
    [5, "General"],
    [23, "General"],
    [50, "General"],
  ])("id %s is %j", (id, code) => {
    expect(builtinFormat(id)).toBe(code);
  });
});
