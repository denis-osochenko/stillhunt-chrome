import { describe, expect, it } from "vitest";
import type { TrackerRow } from "../../tracker/types";
import { countChains } from "./chain-count";

const row = (status: string[], n = 0): TrackerRow => ({
  ref: { key: `c${n}|t`, hint: n + 2 } as never,
  company: `c${n}`,
  title: "t",
  status,
  extra: {},
});

describe("countChains", () => {
  it("is 0 for no rows", () => {
    expect(countChains([])).toBe(0);
  });
  it("counts only rows with more than one label", () => {
    expect(
      countChains([
        row([], 1),
        row(["Applied"], 2),
        row(["Applied", "HR screening"], 3),
        row(["Saved", "Applied", "Offer"], 4),
      ]),
    ).toBe(2);
  });
});
