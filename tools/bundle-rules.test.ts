import { describe, expect, it } from "vitest";
import { BUDGET, bundleProblems } from "./bundle-rules";

describe("bundleProblems", () => {
  it("accepts a bundle exactly at the budget", () => {
    expect(bundleProblems("x", BUDGET)).toEqual([]);
  });

  it("rejects an oversized bundle", () => {
    expect(bundleProblems("x", BUDGET + 5)).toEqual(["over budget by 5 bytes"]);
  });

  it("rejects Svelte error-link markers", () => {
    const p = bundleProblems("throw new Error('https://svelte.dev/e/foo')", 50);
    expect(p).toEqual(['contains forbidden marker "svelte.dev/e/"']);
  });

  it("rejects Svelte internals regardless of case", () => {
    const p = bundleProblems("import 'Svelte/Internal'", 50);
    expect(p).toEqual(['contains forbidden marker "svelte/internal"']);
  });

  it("reports every problem", () => {
    expect(
      bundleProblems("svelte/internal svelte.dev/e/", BUDGET + 1),
    ).toHaveLength(3);
  });
});
