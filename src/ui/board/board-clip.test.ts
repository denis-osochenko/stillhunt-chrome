import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("src/ui/board/Board.svelte", "utf8");

describe("board area", () => {
  // The overlay panel slides in from off-screen; unclipped, the page grew and focus
  // scrolled the whole window sideways mid-slide (the UI jumped and blinked).
  it("clips the sliding panel, and clip (not hidden) so focus cannot scroll it", () => {
    const at = src.indexOf("\n  .main {");
    expect(at).toBeGreaterThanOrEqual(0);
    expect(src.slice(at, src.indexOf("}", at))).toContain("overflow: clip");
  });
});
