import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("src/ui/board/DateFilter.svelte", "utf8");

/** Declarations of the rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const at = src.indexOf(`\n  ${selector} {`);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return src.slice(src.indexOf("{", at) + 1, src.indexOf("}", at));
}

// base.css `button + button { margin-left }` and `button:hover:not(:disabled)` are page rules
// for side-by-side buttons; the popover's stacked options and joined toggle must opt out.
describe("date popover layout", () => {
  it("stacks every option flush, not shifted by the side-by-side button gap", () => {
    expect(rule(".opt")).toContain("margin-left: 0");
  });

  it("centres an option's text in its row, so the hover and selected fills sit evenly", () => {
    expect(rule(".opt")).toContain("align-items: center");
  });

  it("joins the Added on / Updated on toggle with no gap", () => {
    expect(rule(".seg button")).toContain("margin-left: 0");
    expect(rule(".seg button + button")).toContain("margin-left: -1px");
    expect(rule(".seg button:first-child")).toContain(
      "border-radius: var(--sh-radius) 0 0 var(--sh-radius)",
    );
    expect(rule(".seg button:last-child")).toContain(
      "border-radius: 0 var(--sh-radius) var(--sh-radius) 0",
    );
  });

  it("hovers an option with a fill, never a border box", () => {
    const hover = rule(".opt:hover:not(:disabled)");
    expect(hover).toContain("border-color: transparent");
    expect(hover).toContain("background: var(--sh-hover)");
  });

  it("lines the group heading up with the option text", () => {
    expect(rule(".group")).toContain("padding: 0 var(--sh-space-4)");
  });
});
