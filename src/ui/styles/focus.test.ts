import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const base = readFileSync("src/ui/styles/base.css", "utf8");
const form = readFileSync("src/ui/job-form/JobForm.svelte", "utf8");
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
    expect(field).toContain("box-shadow: var(--sh-focus-ring)");
  });

  it("marks invalid fields with the alert border", () => {
    expect(rule(base, 'input[aria-invalid="true"]')).toContain(
      "border-color: var(--sh-alert)",
    );
  });

  it("shows focus of the popup's band lines on their bottom rule, not as a box ring", () => {
    const line = rule(form, ".line:focus-within {");
    expect(line).toContain("border-bottom-color: var(--sh-bar-text)");
    const input = rule(form, ".line input,");
    expect(input).toContain("box-shadow: none");
    expect(input).toContain("border: 0");
  });

  it("keeps the boxed popup fields (Salary, Notes) on the shared field style", () => {
    expect(form).not.toMatch(/\.field input\s*{[^}]*border/);
  });
});

describe("popup header", () => {
  it("builds on the brand bar with 40px icon buttons in the bar icon colour", () => {
    expect(header).toContain("<BrandBar");
    expect(header).toContain('size="popup"');
    const icon = rule(header, "button.icon {");
    expect(icon).toContain("width: var(--sh-control)");
    expect(icon).toContain("color: var(--sh-bar-icon)");
  });
});
