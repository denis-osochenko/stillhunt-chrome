import { describe, expect, it } from "vitest";
import { msToNextMidnight } from "./midnight";

describe("msToNextMidnight", () => {
  it("is the time to just after the next local midnight", () => {
    expect(msToNextMidnight(new Date(Date.UTC(2026, 11, 18, 23, 59, 30)))).toBe(
      31_000,
    );
  });
  it("is a full day plus 1 s at midnight itself", () => {
    expect(msToNextMidnight(new Date(Date.UTC(2026, 11, 18, 0, 0, 0)))).toBe(
      86_401_000,
    );
  });
  it("crosses a month and year end", () => {
    expect(msToNextMidnight(new Date(Date.UTC(2026, 11, 31, 12, 0, 0)))).toBe(
      12 * 3_600_000 + 1000,
    );
  });
});
