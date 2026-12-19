// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

// Runs in order: the second test sees what the first one leaked (test/setup.ts resets it).
describe("shared test setup", () => {
  it("lets a test leave a hash behind", () => {
    location.hash = "#board";
    expect(location.hash).toBe("#board");
  });

  it("starts the next test on a blank address", () => {
    expect(location.hash).toBe("");
  });
});
