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
  it("rings buttons, links, radios and checkboxes with a --sh-focus outline", () => {
    const ring = rule(base, ":focus-visible {");
    expect(ring).toContain("outline: 2px solid var(--sh-focus)");
    expect(ring).toContain("outline-offset: 2px");
  });

  it("uses no dawn colour in any focus rule", () => {
    for (const m of base.matchAll(/[^{}]*:focus-visible[^{]*{[^}]*}/g))
      expect(m[0]).not.toContain("--sh-dawn");
  });

  it("shows text-field focus on the field's border with a halo, not as a ring around it", () => {
    const sel =
      /input:not\(\[type="radio"\], \[type="checkbox"\]\):focus-visible,\s*select:focus-visible,\s*textarea:focus-visible \{/;
    expect(base).toMatch(sel);
    const field = rule(base, "textarea:focus-visible {");
    expect(field).toContain("outline: none");
    expect(field).toContain("border-color: var(--sh-focus)");
    expect(field).toContain("box-shadow: 0 0 0 3px var(--sh-focus-halo)");
  });

  it("marks invalid fields with the alert border", () => {
    expect(rule(base, 'input[aria-invalid="true"]')).toContain(
      "border-color: var(--sh-alert)",
    );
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
