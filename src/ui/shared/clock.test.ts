import { expect, it } from "vitest";
import { clock } from "./clock";

it("shows hours and minutes in local time, and nothing without a time", () => {
  expect(clock(new Date(2026, 0, 2, 4, 5).getTime())).toBe("04:05");
  expect(clock(new Date(2026, 0, 2, 14, 32).getTime())).toBe("14:32");
  expect(clock(null)).toBe("");
  expect(clock(undefined)).toBe("");
});
