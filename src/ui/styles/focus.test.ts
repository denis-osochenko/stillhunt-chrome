import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const base = readFileSync("src/ui/styles/base.css", "utf8");
const form = readFileSync("src/ui/popup/PopupForm.svelte", "utf8");
const header = readFileSync("src/ui/popup/PopupHeader.svelte", "utf8");

/** The declarations of the first rule whose selector list starts with `selector`. */
function rule(css: string, selector: string): string {
  const at = css.indexOf(selector);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
}

describe("keyboard focus", () => {
  it("keeps the dawn ring for buttons and links", () => {
    expect(rule(base, ":focus-visible {")).toContain(
      "outline: 3px solid var(--sh-dawn)",
    );
  });

  it("shows text-field focus on the field's border, not as a ring around it", () => {
    const field = rule(base, 'input:not([type="radio"]):focus-visible,');
    expect(base).toMatch(
      /input:not\(\[type="radio"\]\):focus-visible,\s*select:focus-visible,\s*textarea:focus-visible \{/,
    );
    expect(field).toContain("outline: none");
    expect(field).toContain("border-color: var(--sh-heading)");
  });

  it("thickens the popup's underline fields and frames the Link box", () => {
    const underline = rule(form, "input.co:focus-visible,");
    expect(underline).toContain("box-shadow: none");
    expect(underline).toContain("border-bottom: 2px solid var(--sh-heading)");
    expect(rule(form, ".box:focus-within {")).toContain(
      "border-color: var(--sh-heading)",
    );
  });
});

describe("popup header", () => {
  it("draws the mark as tall as the two lines beside it", () => {
    const mark = rule(header, "header :global(.sh-mark) {");
    expect(mark).toContain("width: 36px");
    expect(mark).toContain("height: 36px");
  });
});
