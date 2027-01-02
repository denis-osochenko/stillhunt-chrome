/** PRD §12: focus returns to what had it when the panel opened. */
import { tick } from "svelte";

const isOutside = (
  el: Element | null,
  root: HTMLElement | undefined,
): el is HTMLElement =>
  el instanceof HTMLElement &&
  el !== document.body &&
  !(root?.contains(el) ?? false);

export function createFocusReturn(root: () => HTMLElement | undefined) {
  let opener: HTMLElement | null = null;
  return {
    /** The element outside the panel that has focus, else `fallback()` when none was remembered yet. */
    remember(fallback: () => HTMLElement | null) {
      const active = document.activeElement;
      if (isOutside(active, root())) opener = active;
      else if (opener === null) opener = fallback();
    },
    /** The panel closes and the focus stays where it is. */
    forget() {
      opener = null;
    },
    /** Focus goes back to the remembered element, else `fallback()`, else the page's `main`. */
    restore(fallback: () => HTMLElement | null) {
      const back = opener;
      opener = null;
      void tick().then(() => {
        const target = back?.isConnected === true ? back : fallback();
        if (target) {
          target.focus();
          return;
        }
        const main = document.querySelector<HTMLElement>("main");
        if (main) {
          main.tabIndex = -1;
          main.focus();
        }
      });
    },
  };
}
