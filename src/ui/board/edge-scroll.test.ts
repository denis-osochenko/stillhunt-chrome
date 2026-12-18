import { describe, expect, it } from "vitest";
import { edgeScroll } from "./edge-scroll";

const rect = { left: 100, right: 1100 };

describe("edgeScroll", () => {
  it("is 0 in the middle and exactly 48 px from an edge", () => {
    expect(edgeScroll(600, rect)).toBe(0);
    expect(edgeScroll(148, rect)).toBe(0);
    expect(edgeScroll(1052, rect)).toBe(0);
  });
  it("scrolls left near the left edge and right near the right edge", () => {
    expect(edgeScroll(147, rect)).toBeLessThan(0);
    expect(edgeScroll(1053, rect)).toBeGreaterThan(0);
  });
  it("is faster closer to the edge and stays bounded", () => {
    expect(Math.abs(edgeScroll(110, rect))).toBeGreaterThan(
      Math.abs(edgeScroll(140, rect)),
    );
    expect(edgeScroll(50, rect)).toBe(edgeScroll(100, rect));
    expect(edgeScroll(1200, rect)).toBe(edgeScroll(1100, rect));
  });
});
