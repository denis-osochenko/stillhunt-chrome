import { describe, expect, it } from "vitest";
import type { Step } from "./controller.svelte";
import { progressStep } from "./progress";

describe("progressStep", () => {
  const cases: [Step, 1 | 2 | 3][] = [
    ["storage", 1],
    ["signIn", 1],
    ["newOrExisting", 2],
    ["statusMode", 2],
    ["working", 2],
    ["confirmOpen", 2],
    ["readOnlyConfirm", 2],
    ["readOnlyRefused", 2],
    ["discard", 2],
    ["error", 2],
    ["excelChoice", 2],
    ["excelNew", 2],
    ["excelConfirm", 2],
    ["excelProblem", 2],
    ["sites", 3],
    ["done", 3],
  ];
  for (const [step, n] of cases) {
    it(`${step} is step ${n}`, () => expect(progressStep(step)).toBe(n));
  }
});

describe("progressStep after an error", () => {
  it("a sign-in failure stays on step 1", () =>
    expect(progressStep("error", "signIn")).toBe(1));
  it("a later failure stays on step 2", () =>
    expect(progressStep("error", "newOrExisting")).toBe(2));
});
