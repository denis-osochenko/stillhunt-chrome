import { expect, it } from "vitest";
import { isFresh, sortCards } from "./time";

it("isFresh boundary", () => {
  expect(isFresh(719)).toBe(true);
  expect(isFresh(720)).toBe(false);
  expect(isFresh(null)).toBe(false);
});

it("sortCards puts untimed cards last, stable", () => {
  expect(
    sortCards([
      { ageMinutes: null },
      { ageMinutes: 60 },
      { ageMinutes: 23 },
      { ageMinutes: null },
      { ageMinutes: 60 },
    ]),
  ).toEqual([2, 1, 4, 0, 3]);
});

it("isFresh takes a window; default stays 720", () => {
  expect(isFresh(100, 60)).toBe(false);
  expect(isFresh(30, 60)).toBe(true);
  expect(isFresh(719)).toBe(true);
  expect(isFresh(720)).toBe(false);
});
