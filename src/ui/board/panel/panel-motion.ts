/** board HLD §7: the card panel's transition. */
import type { TransitionConfig } from "svelte/transition";
import { growX, slideInX } from "../shared/motion";
import type { PanelMode } from "./panel-size.svelte";

export function panelMotion(
  node: Element,
  p: { mode: PanelMode; duration: number },
): TransitionConfig {
  return p.mode === "docked" ? growX(node, p) : slideInX(node, p);
}
