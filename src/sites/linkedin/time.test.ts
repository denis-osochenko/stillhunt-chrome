import { expect, it } from "vitest";
import { parseAgeMinutes } from "./time";

it("parseAgeMinutes", () => {
  expect(parseAgeMinutes("Posted 23 minutes ago")).toBe(23);
  expect(parseAgeMinutes("Reposted 3 hours ago")).toBe(180);
  expect(parseAgeMinutes("1 day ago")).toBe(1440);
  expect(parseAgeMinutes("2 weeks ago")).toBe(20160);
  expect(parseAgeMinutes("1 month ago")).toBe(43200);
  expect(parseAgeMinutes("Posted just now")).toBe(0);
  expect(parseAgeMinutes("Viewed")).toBeNull();
  expect(parseAgeMinutes(null)).toBeNull();
});

it("Posted 30 seconds ago is 0", () => {
  expect(parseAgeMinutes("Posted 30 seconds ago")).toBe(0);
});

it("1 year ago is 525600", () => {
  expect(parseAgeMinutes("1 year ago")).toBe(525600);
});

it("Reposted 2 years ago is 1051200", () => {
  expect(parseAgeMinutes("Reposted 2 years ago")).toBe(1051200);
});
