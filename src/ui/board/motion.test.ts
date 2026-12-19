import { describe, it, expect, vi, afterEach } from "vitest";
import type { TransitionConfig } from "svelte/transition";
import {
  motionMs,
  growX,
  slideInX,
  panelMotion,
  MOTION_MS,
  DRAG_MOTION_MS,
} from "./motion";

function cssOf(t: TransitionConfig, progress: number): string {
  if (!t.css) throw new Error("expected css transition");
  return t.css(progress, 0);
}

afterEach(() => vi.unstubAllGlobals());

function node(): Element {
  return {
    getBoundingClientRect: () => ({ width: 200 }),
  } as unknown as Element;
}

describe("motionMs", () => {
  it("returns base when matchMedia is absent", () => {
    expect(motionMs(180)).toBe(180);
  });

  it("returns 0 when reduced motion is requested", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("reduce"),
    }));
    expect(motionMs(180)).toBe(0);
  });
});

describe("durations (board HLD: 180 ms ease-out, 120 ms when a drag swaps the strip)", () => {
  it("are 180 ms and 120 ms", () => {
    expect(MOTION_MS).toBe(180);
    expect(DRAG_MOTION_MS).toBe(120);
  });
});

describe("growX", () => {
  it("grows from 0 to node width", () => {
    const t = growX(node(), { duration: 180 });
    expect(t.duration).toBe(180);
    expect(cssOf(t, 0)).toContain("flex: 0 0 0px");
    expect(cssOf(t, 1)).toContain("flex: 0 0 200px");
    expect(cssOf(t, 0.5)).toContain("100px");
  });
});

describe("slideInX", () => {
  it("slides in from node width", () => {
    const t = slideInX(node(), { duration: 180 });
    expect(cssOf(t, 0)).toContain("translateX(200px)");
    expect(cssOf(t, 1)).toContain("translateX(0px)");
  });
});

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
