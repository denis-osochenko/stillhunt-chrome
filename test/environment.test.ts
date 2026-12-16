import { describe, expect, it } from "vitest";
import { DEFAULT_INCLUDE, LIVE_INCLUDE } from "../vitest.include";

// Guards the test-speed setup: files without a `@vitest-environment` docblock
// must run in plain Node, so happy-dom is only created for files that need it.
describe("default test environment", () => {
  it("is node (no DOM globals)", () => {
    expect(typeof document).toBe("undefined");
    expect(typeof window).toBe("undefined");
  });
});

describe("live tests", () => {
  it("live tests are outside the default include", () => {
    const include = DEFAULT_INCLUDE;
    expect(include.length).toBeGreaterThan(0);
    // Every default pattern ends in .test.ts, which a *.live.ts file never matches.
    expect(include.every((g) => g.endsWith(".test.ts"))).toBe(true);
    expect(include.some((g) => g.includes("live"))).toBe(false);
    expect(LIVE_INCLUDE).toEqual(["test/live/**/*.live.ts"]);
  });
});
