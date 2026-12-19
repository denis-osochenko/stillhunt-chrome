import { describe, expect, it } from "vitest";
import { countText } from "./count-text";

const LOADED = new Date(2026, 11, 18, 14, 5).getTime();

describe("count-text", () => {
  it("count text", () => {
    expect(countText(47, 47, false, LOADED)).toBe("47 jobs · 14:05");
    expect(countText(31, 47, true, LOADED)).toBe("31 of 47 jobs · 14:05");
    expect(countText(1, 1, false, null)).toBe("1 job");
  });
});
