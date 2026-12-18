import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const options = readFileSync("src/ui/options/Options.svelte", "utf8");
const actions = readFileSync("src/ui/board/BoardActions.svelte", "utf8");
const dates = readFileSync("src/ui/board/DateFilter.svelte", "utf8");

/** Declarations of the rule whose selector is exactly `selector`. */
function rule(src: string, selector: string): string {
  const at = src.indexOf(`${selector} {`);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return src.slice(src.indexOf("{", at) + 1, src.indexOf("}", at));
}

// base.css `button:hover:not(:disabled)` (0,2,1) outranks a scoped `.x` (0,2,0) and paints
// the page's translucent --sh-hover with a page-dark border: invisible on the pine bar.
describe("header bar buttons on hover", () => {
  it.each([
    ["Options", ".back", "--sh-bar-text"],
    ["BoardActions", ".add", "--sh-paper"],
    ["DateFilter", ".chip", "--sh-surface"],
  ])("keeps %s %s light", (file, cls, fill) => {
    const hover = rule(
      { Options: options, BoardActions: actions, DateFilter: dates }[file] ??
        "",
      `${cls}:hover:not(:disabled)`,
    );
    expect(hover).toMatch(
      new RegExp(`background: color-mix\\(in srgb, var\\(${fill}\\)`),
    );
    expect(hover).toContain("border-color:");
    expect(hover).not.toContain("--sh-hover");
  });

  it("gives the outlined bar buttons a bar-coloured hover", () => {
    const hover = rule(actions, ".bar-btn:hover:not(:disabled)");
    expect(hover).toContain("background: var(--sh-bar-line)");
    expect(hover).toContain("border-color: var(--sh-bar-text)");
  });
});
