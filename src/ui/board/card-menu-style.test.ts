import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("src/ui/board/CardMenu.svelte", "utf8");

/** Declarations of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const at = src.indexOf(`\n  ${selector} {`);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return src.slice(src.indexOf("{", at) + 1, src.indexOf("}", at));
}

describe("card menu items", () => {
  // base.css `button + button { margin-left }` pushed every item after the first right,
  // misaligning the statuses and shifting their hover fill past the menu edge.
  it("stack flush left, opting out of the side-by-side button gap", () => {
    expect(rule(".it")).toContain("margin-left: 0");
  });
});
