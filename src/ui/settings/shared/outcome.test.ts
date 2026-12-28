import { describe, expect, it } from "vitest";
import { describeOutcome } from "./outcome";

describe("describeOutcome", () => {
  it("says nothing for a saved change", () => {
    expect(describeOutcome({ status: "done", result: null })).toBeNull();
  });

  it("gives the reason of a failed change", () => {
    expect(
      describeOutcome({
        status: "failed",
        error: { code: "ReadOnly", message: "This spreadsheet is view-only." },
      }),
    ).toBe("Could not save: This spreadsheet is view-only.");
  });

  it("says a waiting change will be saved later", () => {
    expect(
      describeOutcome({
        status: "queued",
        id: "q1",
        error: { code: "Offline", message: "raw" },
      }),
    ).toBe(
      "Not saved yet (Can't reach Google right now. Check your connection and try again.). It will be saved when the tracker is reachable again.",
    );
  });
});
