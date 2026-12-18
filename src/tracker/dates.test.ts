import { describe, expect, it } from "vitest";
import {
  formatDay,
  localDateToSerial,
  serialToLocalDate,
  todayLocal,
  toLocalDate,
} from "./dates";

describe("dates", () => {
  it("todayLocal uses local fields", () => {
    expect(todayLocal(new Date(2026, 10, 19, 23, 30))).toBe("2026-11-19");
  });
  it("serialToLocalDate", () => {
    expect(serialToLocalDate(46345)).toBe("2026-11-19");
  });
  it("round-trips on a DST day", () => {
    expect(serialToLocalDate(localDateToSerial("2026-03-08"))).toBe(
      "2026-03-08",
    );
  });
  it("toLocalDate", () => {
    expect(toLocalDate(46345.75)).toBe("2026-11-19");
    expect(toLocalDate(" 2026-01-02 ")).toBe("2026-01-02");
    expect(toLocalDate("Jan 2")).toBeUndefined();
    expect(toLocalDate(null)).toBeUndefined();
    expect(toLocalDate(true)).toBeUndefined();
  });
  it("2024-02-29 is a date", () => {
    expect(toLocalDate("2024-02-29")).toBe("2024-02-29");
  });
  it("2024-02-31 is not a date", () => {
    expect(toLocalDate("2024-02-31")).toBeUndefined();
  });
  it("2024-13-45 is not a date", () => {
    expect(toLocalDate("2024-13-45")).toBeUndefined();
  });
});

describe("formatDay", () => {
  it("formats a day without the year", () => {
    expect(formatDay("2026-12-16")).toBe("16 Dec");
  });
  it("formats a day with the year", () => {
    expect(formatDay("2026-12-16", { year: true })).toBe("16 Dec 2026");
  });
  it("leaves anything that is not a date unchanged", () => {
    expect(formatDay("not a date")).toBe("not a date");
    expect(formatDay("2026-13-05")).toBe("2026-13-05");
    expect(formatDay("")).toBe("");
  });
});
