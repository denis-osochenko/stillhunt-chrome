import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findStyleViolations } from "../../../tools/style-rules";
import type { Step } from "./controller.svelte";
import { progressStep } from "./progress";

describe("progressStep", () => {
  const cases: [Step, 1 | 2 | 3][] = [
    ["signIn", 1],
    ["newOrExisting", 2],
    ["statusMode", 2],
    ["working", 2],
    ["confirmOpen", 2],
    ["readOnlyConfirm", 2],
    ["readOnlyRefused", 2],
    ["discard", 2],
    ["error", 2],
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

describe("onboarding style rules", () => {
  const files = [
    "Onboarding.svelte",
    "Progress.svelte",
    "steps/ChooseStep.svelte",
    "steps/ConfirmOpenStep.svelte",
    "steps/DiscardStep.svelte",
    "steps/DoneStep.svelte",
    "steps/ErrorStep.svelte",
    "steps/NewTrackerStep.svelte",
    "steps/ReadOnlyConfirmStep.svelte",
    "steps/ReadOnlyRefusedStep.svelte",
    "steps/SignInStep.svelte",
    "steps/WorkingStep.svelte",
  ];
  for (const file of files) {
    it(`${file} has no style violations`, () => {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      expect(findStyleViolations(file, source)).toEqual([]);
    });
  }
});

describe("progress caption", () => {
  const source = readFileSync("src/ui/onboarding/Progress.svelte", "utf8");
  const caption = /\.caption\s*{([^}]*)}/.exec(source)?.[1] ?? "";

  it("keeps a clear gap below the strip, not tight against it", () => {
    expect(caption).toMatch(/margin:\s*var\(--sh-space-3\) 0 0/);
  });
});
