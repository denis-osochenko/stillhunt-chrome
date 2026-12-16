import { describe, expect, it } from "vitest";

import { trackerTitle } from "./title";

describe("trackerTitle", () => {
  it("names a tracker with its year and zero-padded month", () => {
    expect(trackerTitle(new Date(2026, 11, 16))).toBe("Job tracker 2026-12");
    expect(trackerTitle(new Date(2027, 0, 1))).toBe("Job tracker 2027-01");
    expect(trackerTitle(new Date(2026, 8, 30))).toBe("Job tracker 2026-09");
  });
});
