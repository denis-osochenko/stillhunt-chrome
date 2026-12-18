/** board HLD §7: transitions for the last column and the card panel. */
import { cubicOut } from "svelte/easing";
import type { TransitionConfig } from "svelte/transition";
import type { PanelMode } from "./panel-size.svelte";

export const MOTION_MS = 180;
export const DRAG_MOTION_MS = 120;

export function motionMs(base: number): number {
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ? 0
    : base;
}

export function growX(
  node: Element,
  p: { duration: number },
): TransitionConfig {
  const w = node.getBoundingClientRect().width;
  return {
    duration: p.duration,
    easing: cubicOut,
    css: (t) => `flex: 0 0 ${t * w}px; min-width: 0; overflow: hidden;`,
  };
}

export function slideInX(
  node: Element,
  p: { duration: number },
): TransitionConfig {
  const w = node.getBoundingClientRect().width;
  return {
    duration: p.duration,
    easing: cubicOut,
    css: (t) => `transform: translateX(${(1 - t) * w}px);`,
  };
}

export function panelMotion(
  node: Element,
  p: { mode: PanelMode; duration: number },
): TransitionConfig {
  return p.mode === "docked" ? growX(node, p) : slideInX(node, p);
}
