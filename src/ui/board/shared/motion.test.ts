import { describe, it, expect, vi, afterEach } from "vitest";
import type { TransitionConfig } from "svelte/transition";
import { motionMs, slideInX, MOTION_MS, DRAG_MOTION_MS } from "./motion";

function cssOf(t: TransitionConfig, progress: number): string {
  if (!t.css) throw new Error("expected css transition");
  return t.css(progress, 0);
}

afterEach(() => vi.unstubAllGlobals());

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

describe("durations (board HLD: 180 ms ease-out, 120 ms for the zones over the strip)", () => {
  it("are 180 ms and 120 ms", () => {
    expect(MOTION_MS).toBe(180);
    expect(DRAG_MOTION_MS).toBe(120);
  });
});

describe("slideInX", () => {
  it("slides in from its own width, without measuring it", () => {
    const measure = vi.fn();
    const node = { getBoundingClientRect: measure } as unknown as Element;
    const t = slideInX(node, { duration: 180 });
    expect(t.duration).toBe(180);
    expect(cssOf(t, 0)).toBe("transform: translateX(100%);");
    expect(cssOf(t, 1)).toBe("transform: translateX(0%);");
    expect(measure).not.toHaveBeenCalled();
  });
});
