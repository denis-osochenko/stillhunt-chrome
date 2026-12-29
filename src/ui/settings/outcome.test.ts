import { describe, expect, it } from "vitest";
import { describeOutcome } from "./outcome";

const error = { code: "Offline", message: "raw" } as const;
const why =
  "Can't reach Google right now. Check your connection and try again.";

describe("describeOutcome", () => {
  it("says nothing of a saved change, and why another one is not saved", () => {
    expect(describeOutcome({ status: "done", result: null })).toBeNull();
    expect(describeOutcome({ status: "failed", error })).toBe(
      `Could not save: ${why}`,
    );
    expect(describeOutcome({ status: "queued", error, id: "1" })).toBe(
      `Not saved yet (${why}). It will be saved when the tracker is reachable again.`,
    );
  });
});
