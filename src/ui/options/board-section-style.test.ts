import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(f, "utf8");
const board = read("src/ui/options/BoardSection.svelte");
const prefs = read("src/ui/options/PreferencesSection.svelte");
const style = (src: string) => src.slice(src.indexOf("<style>"));

/** Declarations of the first rule whose selector is exactly `selector`. */
function rule(src: string, selector: string): string {
  const at = src.indexOf(`\n  ${selector} {`);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return src.slice(src.indexOf("{", at) + 1, src.indexOf("}", at)).trim();
}

describe("Board settings layout", () => {
  it("uses the Adding jobs grid, so the stale select is as wide as Default status", () => {
    expect(rule(style(board), ".fields")).toBe(rule(style(prefs), ".fields"));
    expect(style(board)).not.toMatch(/\.field select\s*\{/);
  });

  it("stretches Column order over the whole row", () => {
    expect(board).toContain('<div class="field wide">');
    expect(rule(style(board), ".field.wide")).toBe("grid-column: 1 / -1;");
    expect(rule(style(board), "ul.order")).not.toContain("max-width");
  });
});
