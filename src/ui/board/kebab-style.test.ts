import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("src/ui/board/Card.svelte", "utf8");

/** Declarations of the rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const at = src.indexOf(`\n  ${selector} {`);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return src.slice(src.indexOf("{", at) + 1, src.indexOf("}", at));
}

/** The first rule whose selector list starts with `prefix`, selector included. */
function ruleList(prefix: string): string {
  const at = src.indexOf(prefix);
  expect(at, `rule ${prefix}`).toBeGreaterThanOrEqual(0);
  return src.slice(at, src.indexOf("}", at));
}

// base.css `button` paints a border and a surface fill on every button, and
// `button:hover:not(:disabled)` (0,2,1) beats a scoped `.more` (0,2,0). The card
// menu must read as a quiet round icon, so it opts out of both.
describe("card menu button", () => {
  it("draws no border and no fill at rest", () => {
    expect(rule(".more")).toContain("border: 0");
    expect(rule(".more")).toContain("background: transparent");
  });

  it("rounds the hit area into a pill", () => {
    expect(rule(".more")).toContain("border-radius: var(--sh-radius-pill)");
  });

  it("opts out of the page button gap", () => {
    expect(rule(".more")).toContain("margin: 0");
  });

  it("hovers with a soft round tint, never the page button border or fill", () => {
    const hover = ruleList(".more:hover:not(:disabled),");
    expect(hover).toContain(
      "background: color-mix(in srgb, var(--sh-text) 9%, transparent)",
    );
    expect(hover).not.toContain("--sh-hover");
    expect(hover).not.toContain("border-color");
  });

  it("keeps the menu button reachable by keyboard while it is hidden", () => {
    const show = ruleList(".card:hover .more,");
    expect(show).toContain(".more:focus-visible");
    expect(show).toContain("opacity: 1");
  });

  it("is three vertical dots, not the ⋯ text glyph", () => {
    expect(src).not.toContain("⋯");
    expect(src).toContain('cy="5.5"');
    expect(src).toContain('cy="12"');
    expect(src).toContain('cy="18.5"');
  });
});
