import { describe, it, expect } from "vitest";
import type { TransitionConfig } from "svelte/transition";
import { growX, slideInX } from "../shared/motion";
import { panelMotion } from "./panel-motion";

function cssOf(t: TransitionConfig, progress: number): string {
  if (!t.css) throw new Error("expected css transition");
  return t.css(progress, 0);
}

function node(): Element {
  return {
    getBoundingClientRect: () => ({ width: 200 }),
  } as unknown as Element;
}

describe("panelMotion", () => {
  it("delegates to growX when docked", () => {
    const n = node();
    expect(cssOf(panelMotion(n, { mode: "docked", duration: 180 }), 0.5)).toBe(
      cssOf(growX(n, { duration: 180 }), 0.5),
    );
  });

  it("delegates to slideInX for overlay and full", () => {
    for (const mode of ["overlay", "full"] as const) {
      const n = node();
      expect(cssOf(panelMotion(n, { mode, duration: 180 }), 0.5)).toBe(
        cssOf(slideInX(n, { duration: 180 }), 0.5),
      );
    }
  });
});
