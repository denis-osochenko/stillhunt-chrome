import { describe, expect, it } from "vitest";
import type { TrackerRow } from "../../tracker/types";
import { trackingSummary } from "./tracker-stats";

const row = (company: string, n: number): TrackerRow => ({
  ref: { key: `${company}${n}` } as never,
  company,
  title: `t${n}`,
  status: [],
  extra: {},
});

describe("trackingSummary", () => {
  it("is null for no rows", () => {
    expect(trackingSummary([])).toBeNull();
  });

  it("uses the singular for one job at one company", () => {
    expect(trackingSummary([row("Acme", 1)])).toBe(
      "Tracking 1 job at 1 company.",
    );
  });

  it("counts companies once, ignoring case and extra spaces", () => {
    expect(
      trackingSummary([row("Acme", 1), row(" acme  ", 2), row("Globex", 3)]),
    ).toBe("Tracking 3 jobs at 2 companies.");
  });

  it("does not count a blank company", () => {
    expect(trackingSummary([row("", 1), row("Acme", 2)])).toBe(
      "Tracking 2 jobs at 1 company.",
    );
  });
});
