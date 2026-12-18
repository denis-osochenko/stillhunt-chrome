import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("src/ui/board/BoardActions.svelte", "utf8");

/** Declarations of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const at = src.indexOf(`\n  ${selector} {`);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return src.slice(src.indexOf("{", at) + 1, src.indexOf("}", at));
}

describe("board bar layout", () => {
  it("centres the filter group between two equal flexible zones", () => {
    expect(rule(".lead")).toContain("flex: 1 1 0");
    expect(rule(".end")).toContain("flex: 1 1 0");
    expect(rule(".end")).toContain("justify-content: flex-end");
  });

  it("keeps the filter group one fixed width, so Clear and the count never shift it", () => {
    expect(rule(".filters")).toContain("flex: 0 1 1040px");
    expect(rule(".search-wrap")).toContain("flex: 1 1 0");
    expect(rule(".search-wrap")).not.toContain("max-width");
  });

  it("puts the count with the filters it reports on", () => {
    const filters = src.slice(
      src.indexOf('<div class="filters">'),
      src.indexOf('<div class="end">'),
    );
    expect(filters).toContain('class="count"');
    expect(filters).toContain("<DateFilter");
  });
});
