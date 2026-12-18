import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(f, "utf8");
const components = read("src/ui/styles/components.css");
const options = read("src/ui/options/Options.svelte");
const actions = read("src/ui/board/BoardActions.svelte");
const dates = read("src/ui/board/DateFilter.svelte");
const icon = read("src/ui/kit/IconButton.svelte");
const header = read("src/ui/app/AppHeader.svelte");

/** Declarations of the rule whose selector is exactly `selector`. */
function rule(src: string, selector: string): string {
  const at = src.indexOf(`${selector} {`);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return src.slice(src.indexOf("{", at) + 1, src.indexOf("}", at));
}

// base.css `button:hover:not(:disabled)` (0,2,1) outranks a scoped `.x` (0,2,0) and paints the
// page's translucent --sh-hover with a page-dark border: invisible on the pine bar.
describe("header bar control system", () => {
  it("outranks base.css hover with element-qualified bar hovers", () => {
    const inset = rule(
      components,
      "button.bar-inset:hover:not(:disabled),\na.bar-inset:hover,\ninput.bar-inset:hover:not(:disabled)",
    );
    expect(inset).toContain("border-color: var(--sh-bar-text)");
    expect(inset).not.toContain("--sh-hover");
    const solid = rule(components, "button.bar-solid:hover:not(:disabled)");
    expect(solid).toMatch(/background: color-mix\(in srgb, var\(--sh-paper\)/);
    expect(solid).not.toContain("--sh-hover");
    const quiet = rule(components, "button.bar-quiet:hover:not(:disabled)");
    expect(quiet).toContain("color: var(--sh-bar-text)");
    expect(quiet).toContain("text-decoration: underline");
  });

  it("makes every bar control 40px tall with no stray margin", () => {
    for (const sel of [
      "button.bar-inset,\na.bar-inset,\ninput.bar-inset",
      "button.bar-solid,\na.bar-solid",
      "button.bar-quiet",
    ]) {
      const r = rule(components, sel);
      expect(r, sel).toContain("height: var(--sh-control)");
      expect(r, sel).toContain("margin: 0");
    }
  });

  it("uses the shared classes on search, date chip, Add job and the Settings view", () => {
    expect(actions).toContain('class="bar-inset search"');
    expect(actions).toContain('class="bar-solid"');
    expect(actions).toContain('class="bar-quiet"');
    expect(dates).toContain('class="bar-inset chip"');
    expect(options).toContain('class="bar-inset open-sheet"');
    expect(options).toContain('class="bar-solid"');
  });

  it("keeps the active date chip the same size, so it cannot jump", () => {
    const on = rule(
      dates,
      "button.chip.on,\n  button.chip.on:hover:not(:disabled)",
    );
    expect(on).toContain("border-color: var(--sh-bar-text)");
    expect(on).toMatch(
      /background: color-mix\(in srgb, var\(--sh-bar-text\) 14%/,
    );
    expect(on).not.toMatch(/padding|height|font|--sh-primary/);
  });

  it("puts 32px between the brand and the controls", () => {
    expect(rule(header, ".actions-row")).toContain(
      "margin-left: var(--sh-space-6)",
    );
  });

  it("lets tooltips escape the bar: only the ripple layer clips", () => {
    expect(rule(header, ".bar")).not.toContain("overflow");
    expect(rule(header, ".clip")).toContain("overflow: hidden");
  });

  it("shows the tooltip after a delay on hover, at once on keyboard focus, never animated under reduced motion", () => {
    expect(rule(icon, ".icon-btn:hover::after")).toContain(
      "transition-delay: 300ms",
    );
    expect(rule(icon, ".icon-btn:focus-visible::after")).toContain(
      "transition-delay: 0s",
    );
    expect(icon).toMatch(
      /prefers-reduced-motion: reduce\) \{\s*\.icon-btn::after \{\s*transition: none/,
    );
  });

  it("gives the icon buttons a bar-coloured hover", () => {
    const hover = rule(icon, "button.icon-btn:hover:not(:disabled)");
    expect(hover).toMatch(
      /background: color-mix\(in srgb, var\(--sh-bar-text\) 12%/,
    );
    expect(hover).not.toContain("--sh-hover");
  });
});
