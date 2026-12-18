import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const base = readFileSync("src/ui/styles/base.css", "utf8");
const step = readFileSync("src/ui/onboarding/steps/ChooseStep.svelte", "utf8");

describe("choice card hover", () => {
  it("is out-specified by nothing in base.css", () => {
    // base: `button:hover:not(:disabled)` is (0,2,1); the card rule must be (0,3,1) or more.
    expect(base).toContain("button:hover:not(:disabled) {");
    expect(step).toContain("button.choice:hover:not(:disabled) {");
  });

  it("keeps the surface background and darkens the border on hover", () => {
    const at = step.indexOf("button.choice:hover:not(:disabled) {");
    const body = step.slice(step.indexOf("{", at), step.indexOf("}", at));
    expect(body).toContain("background: var(--sh-surface)");
    expect(body).toContain("border-color: var(--sh-heading)");
    expect(body).not.toContain("transform");
  });
});

describe("choice card spacing", () => {
  it("resets the margin base.css puts between adjacent buttons", () => {
    expect(base).toContain("button + button {");
    const at = step.indexOf("button.choice {");
    expect(step.slice(step.indexOf("{", at), step.indexOf("}", at))).toContain(
      "margin: 0",
    );
  });
});
