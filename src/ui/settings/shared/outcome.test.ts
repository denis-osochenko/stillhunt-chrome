import { describe, expect, it } from "vitest";
import { describeOutcome } from "./outcome";

describe("describeOutcome", () => {
  it("says nothing for a saved write", () => {
    expect(describeOutcome({ status: "done", result: null })).toBeNull();
  });
  it("gives the reason of a failed write", () => {
    expect(
      describeOutcome({
        status: "failed",
        error: {
          code: "Duplicate",
          message: "“GitHub” is already in the list.",
        },
      }),
    ).toBe("Could not save: “GitHub” is already in the list.");
  });
  it("says a queued write will be saved when the tracker is reachable", () => {
    const text = describeOutcome({
      status: "queued",
      id: "w1",
      error: { code: "Offline", message: "fetch failed" },
    });
    expect(text).toMatch(/^Not saved yet \(Can't reach Google right now\./);
    expect(text).toMatch(
      /It will be saved when the tracker is reachable again\.$/,
    );
  });
});
