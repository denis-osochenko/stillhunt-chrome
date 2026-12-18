import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const colSrc = readFileSync("src/ui/board/Column.svelte", "utf8");
const zoneSrc = readFileSync("src/ui/board/DropZones.svelte", "utf8");

/** Declarations of the rule whose selector is exactly `selector`. */
function rule(src: string, selector: string): string {
  const at = src.indexOf(`\n  ${selector} {`);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return src.slice(src.indexOf("{", at) + 1, src.indexOf("}", at));
}

// base.css `main > section` and `button + button` are Settings-page rules that
// also hit the board's columns and drop zones; they must opt out.
describe("board column and drop zone styles", () => {
  it("opts the column out of the Settings main > section gap and border", () => {
    const col = rule(colSrc, ".col");
    expect(col).toContain("padding: 0");
    expect(col).toContain("border-top: 0");
  });

  it("lets drop zones share the column height and stay flush left", () => {
    const zone = rule(zoneSrc, ".zone");
    expect(zone).toContain("margin-left: 0");
    expect(zone).not.toContain("max-height");
  });

  it("draws the collapse button as a right chevron, not the ⟨ glyph", () => {
    expect(colSrc).not.toContain("⟨");
    expect(colSrc).toContain('d="M9 6l6 6-6 6"');
  });

  it("keeps the collapse button from making the last column's header taller", () => {
    expect(rule(colSrc, ".fold")).toContain(
      "margin-block: calc(-1 * var(--sh-space-1))",
    );
  });
});
