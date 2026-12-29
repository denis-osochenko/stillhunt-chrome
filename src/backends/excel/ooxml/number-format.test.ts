import { describe, expect, it } from "vitest";
import { builtinFormat, formatNumber, isDateFormat } from "./number-format";

describe("formatNumber: General", () => {
  it.each([
    [5, "5"],
    [0.1 + 0.2, "0.3"],
    [1234567890123, "1234567890123"],
    [-2.5, "-2.5"],
  ])("shows %s as %s", (value, text) => {
    expect(formatNumber(value, "General")).toBe(text);
  });

  it("treats an empty code as General", () => {
    expect(formatNumber(7, "")).toBe("7");
  });

  it("shows an @ text format as General", () => {
    expect(formatNumber(5, "@")).toBe("5");
  });

  it("falls back to General for a code it cannot read", () => {
    expect(formatNumber(5, "0.00E+00")).toBe("5");
    expect(formatNumber(5, "# ?/?")).toBe("5");
  });
});

describe("formatNumber: digits and rounding", () => {
  it.each([
    [2.5, "0", "3"],
    [2, "0.00", "2.00"],
    [1234567, "#,##0", "1,234,567"],
    [-1234.5, "#,##0.00", "-1,234.50"],
    [1.005, "0.00", "1.01"],
    [0.5, "#.##", ".5"],
    [0, "#,##0", "0"],
    [1.25, "0.0#", "1.25"],
    [1, "0.0#", "1.0"],
    [1, "0.#", "1."],
  ])("shows %s with %s as %s", (value, code, text) => {
    expect(formatNumber(value, code)).toBe(text);
  });

  it("scales a percent code by 100", () => {
    expect(formatNumber(0.256, "0%")).toBe("26%");
    expect(formatNumber(0.256, "0.0%")).toBe("25.6%");
  });

  it("shows quoted and bracketed currency literals", () => {
    expect(formatNumber(5000, '"$"#,##0')).toBe("$5,000");
    expect(formatNumber(5000, "[$€-407] #,##0")).toBe("€ 5,000");
    expect(formatNumber(10, '#,##0 "USD"')).toBe("10 USD");
  });

  it("drops colours and conditions in brackets", () => {
    expect(formatNumber(5, "[Red]0")).toBe("5");
    expect(formatNumber(5, "[>=3]0")).toBe("5");
  });

  it("uses the section for the sign of the value", () => {
    expect(formatNumber(5, '0;(0);"-"')).toBe("5");
    expect(formatNumber(-5, '0;(0);"-"')).toBe("(5)");
    expect(formatNumber(0, '0;(0);"-"')).toBe("-");
  });

  it("puts a minus sign in front of a negative value with one section", () => {
    expect(formatNumber(-5, '"$"#,##0')).toBe("-$5");
  });
});

describe("formatNumber: dates and times", () => {
  it.each([
    [46387, "yyyy-mm-dd", "2026-12-31"],
    [46387, "d mmm yyyy", "31 Dec 2026"],
    [46387, "dd/mm/yy", "31/12/26"],
    [46387, "mmmm d, yyyy", "December 31, 2026"],
    [46387, "ddd", "Thu"],
    [46387, "m/d/yyyy", "12/31/2026"],
    [0, "yyyy-mm-dd", "1899-12-30"],
    [0.75, "h:mm AM/PM", "6:00 PM"],
    [0.5, "hh:mm:ss", "12:00:00"],
    [46387.25, "yyyy-mm-dd hh:mm", "2026-12-31 06:00"],
    [1.5, "[h]:mm", "36:00"],
    [0.5, "mm:ss", "00:00"],
    [46387, "mm", "12"],
  ])("shows %s with %s as %s", (value, code, text) => {
    expect(formatNumber(value, code)).toBe(text);
  });

  it("shows a 12-hour time that ends in a quoted AM", () => {
    expect(formatNumber(0.25, 'h:mm "a.m."')).toBe("6:00 a.m.");
  });

  it("does not treat quoted letters as date parts", () => {
    expect(formatNumber(46387, '"day" d')).toBe("day 31");
  });
});

describe("isDateFormat", () => {
  it.each(["yyyy-mm-dd", "d mmm yyyy", "h:mm AM/PM", "[h]:mm", "hh:mm:ss"])(
    "is true for %s",
    (code) => {
      expect(isDateFormat(code)).toBe(true);
    },
  );

  it.each(["General", "0.00", "#,##0", '"mm"', "@"])(
    "is false for %s",
    (code) => {
      expect(isDateFormat(code)).toBe(false);
    },
  );
});

describe("builtinFormat", () => {
  it.each([
    [0, "General"],
    [1, "0"],
    [2, "0.00"],
    [3, "#,##0"],
    [4, "#,##0.00"],
    [9, "0%"],
    [10, "0.00%"],
    [14, "m/d/yyyy"],
    [15, "d-mmm-yy"],
    [18, "h:mm AM/PM"],
    [22, "m/d/yyyy h:mm"],
    [37, "#,##0 ;(#,##0)"],
    [40, "#,##0.00;[Red](#,##0.00)"],
    [45, "mm:ss"],
    [46, "[h]:mm:ss"],
    [49, "@"],
  ])("gives the code of id %s", (id, code) => {
    expect(builtinFormat(id)).toBe(code);
  });

  it("gives undefined for an id that is not defined", () => {
    expect(builtinFormat(100)).toBeUndefined();
  });
});

describe("formatNumber: thousands and decimal scaling", () => {
  it.each([
    [1234567, '0.0,,"M"', "1.2M"],
    [1234567, '$#,##0.0,"K"', "$1,234.6K"],
    [1234567, "0,", "1235"],
  ])("scales %s with %s to %s", (value, code, text) => {
    expect(formatNumber(value, code)).toBe(text);
  });
});

describe("formatNumber: General inside a section", () => {
  it.each([
    [5, 'General" kg"', "5 kg"],
    [5, "[Red]General", "5"],
    [0, "0;-0;General", "0"],
    [-5, "0;-0;General", "-5"],
  ])("shows %s with %s as %s", (value, code, text) => {
    expect(formatNumber(value, code)).toBe(text);
  });
});

describe("formatNumber: text placeholder next to literals", () => {
  it("shows the number between the literals", () => {
    expect(formatNumber(5, '"ID "@')).toBe("ID 5");
  });
});

describe("formatNumber: conditions", () => {
  it("falls back to General for the whole code when a section has a condition", () => {
    expect(formatNumber(2, '[>=1000]#,##0" big";0.00')).toBe("2");
    expect(formatNumber(2.5, "[<0]0;0.00")).toBe("2.5");
  });

  it("keeps a colour without a condition", () => {
    expect(formatNumber(2, "[Blue]0.00")).toBe("2.00");
  });
});

describe("formatNumber: digits between literals", () => {
  it.each([
    [5551234567, "(###) ###-####", "(555) 123-4567"],
    [123456789, "000-00-0000", "123-45-6789"],
  ])("places the digits of %s with %s as %s", (value, code, text) => {
    expect(formatNumber(value, code)).toBe(text);
  });

  it("falls back to General when the code has decimals or thousands", () => {
    expect(formatNumber(12.5, "000-0.0")).toBe("12.5");
    expect(formatNumber(1234, "0-#,##0")).toBe("1234");
  });
});

describe("formatNumber: fractional seconds", () => {
  it.each([
    [0.5, "h:mm:ss.000", "12:00:00.000"],
    [0.51, "mmss.0", "1424.0"],
    [0.5 + 0.4 / 86400, "h:mm:ss.0", "12:00:00.4"],
  ])("shows %s with %s as %s", (value, code, text) => {
    expect(formatNumber(value, code)).toBe(text);
  });
});

describe("formatNumber: A/P and month names", () => {
  it("shows a one-letter A or P", () => {
    expect(formatNumber(0.75, "h:mm A/P")).toBe("6:00 P");
    expect(formatNumber(0.25, "h:mm A/P")).toBe("6:00 A");
  });

  it("always shows mmm and mmmm as month names, also next to hours", () => {
    expect(formatNumber(46387, "mmm")).toBe("Dec");
    expect(formatNumber(46387.75, "h:mmmm")).toBe("18:December");
  });
});

describe("formatNumber: unhandled symbols", () => {
  it("falls back to General instead of dropping a symbol", () => {
    expect(formatNumber(5000, "§q#,##0")).toBe("5000");
    expect(formatNumber(5, "[>=x]0")).toBe("5");
  });

  it("keeps currency symbols and other scripts that stand without quotes", () => {
    expect(formatNumber(5000, "£#,##0")).toBe("£5,000");
    expect(formatNumber(5000, "#,##0 €")).toBe("5,000 €");
    expect(formatNumber(5000, "¥#,##0")).toBe("¥5,000");
    expect(formatNumber(46387, "yyyy年")).toBe("2026年");
  });

  it("shows dates of a language without its bracket", () => {
    expect(formatNumber(46387, "[DBNum1]yyyy-mm-dd")).toBe("2026-12-31");
    expect(formatNumber(46387, "[ENG]d mmm yyyy")).toBe("31 Dec 2026");
    expect(isDateFormat("[ENG]d mmm yyyy")).toBe(true);
  });

  it("scales General by a percent sign and leaves unused places empty", () => {
    expect(formatNumber(5, "General%")).toBe("500%");
    expect(formatNumber(0, "###-###")).toBe("-");
    expect(formatNumber(0, "000-000")).toBe("000-000");
  });

  it("drops only the colour names", () => {
    expect(formatNumber(5, "[Blue]0")).toBe("5");
    expect(formatNumber(5, "[Color12]0")).toBe("5");
  });
});

describe("formatNumber: every built-in in the brief", () => {
  it.each([
    [46387, 16, "31-Dec"],
    [46387, 17, "Dec-26"],
    [0.75, 19, "6:00:00 PM"],
    [0.75, 20, "18:00"],
    [0.75, 21, "18:00:00"],
    [-1234, 38, "(1,234)"],
    [-1234.5, 39, "(1,234.50)"],
    [0.51, 47, "1424.0"],
    [1234, 48, "1234"],
  ])("shows %s in built-in %s as %s", (value, id, text) => {
    expect(formatNumber(value, builtinFormat(id) ?? "")).toBe(text);
  });
});
