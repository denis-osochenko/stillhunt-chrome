/** board HLD §7: the durations of the board's motion and the card panel's slide. */
import { cubicOut } from "svelte/easing";
import type { TransitionConfig } from "svelte/transition";

export const MOTION_MS = 180;
export const DRAG_MOTION_MS = 120;

export function motionMs(base: number): number {
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ? 0
    : base;
}

/** In percent of the node's own width: measuring it would force a layout in the middle of the opening. */
export function slideInX(
  _node: Element,
  p: { duration: number },
): TransitionConfig {
  return {
    duration: p.duration,
    easing: cubicOut,
    css: (t) => `transform: translateX(${(1 - t) * 100}%);`,
  };
}
