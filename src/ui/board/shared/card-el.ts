/** board HLD §7, §8.3: finding a card in the DOM, and following it with the focus. */
import { tick } from "svelte";
import type { BoardController } from "../state/controller.svelte";

/** The board's card element of a row key. */
export const cardEl = (k: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>("[data-key]")].find(
    (e) => e.dataset.key === k,
  );

type Shown = Pick<BoardController, "board" | "view">;
type Part = ".body" | ".more";

/** What stands for the card now: a button of its own, or the strip of the last column when that is folded. */
function standIn(ctl: Shown, key: string, part: Part): HTMLElement | null {
  const last = ctl.board.columns.at(-1);
  const folded =
    !ctl.view.lastExpanded && last?.cards.some((c) => c.key === key);
  return folded
    ? document.querySelector<HTMLElement>(".strip")
    : (cardEl(key)?.querySelector<HTMLElement>(`button${part}`) ?? null);
}

/** any-status PRD §7: after a change the focus goes to the card, wherever it stands once the board is redrawn. */
export async function focusCard(
  ctl: Shown,
  key: string,
  part: Part,
): Promise<void> {
  await tick();
  const target = standIn(ctl, key, part);
  if (!target) return;
  ignoreHeld(target);
  target.focus();
}

/**
 * Called before the board is redrawn. A card that is sorted into another place, or goes back after
 * a refused change, leaves the page for a moment, and the browser drops the focus it held.
 */
export async function keepFocus(ctl: Shown): Promise<void> {
  const el = document.activeElement;
  const key = el?.closest<HTMLElement>("[data-key]")?.dataset.key;
  if (!(el instanceof HTMLElement) || key === undefined) return;
  const part = el.closest(".more, .menu") ? ".more" : ".body";
  // Somebody who uses the mouse may have scrolled on: only the keyboard's focus is brought into view.
  const preventScroll = !el.matches(":focus-visible");
  await tick();
  if (document.activeElement !== document.body) return;
  const target = el.isConnected ? el : standIn(ctl, key, part);
  if (!target) return;
  ignoreHeld(target);
  target.focus({ preventScroll });
}

/** The Enter that made the change may still be down: its repeats must not press what has the focus now. */
function ignoreHeld(el: HTMLElement) {
  const end = new AbortController();
  const { signal } = end;
  el.addEventListener(
    "keydown",
    (e) => {
      if (e.repeat) e.preventDefault();
      else end.abort();
    },
    { signal },
  );
  for (const type of ["keyup", "blur"])
    el.addEventListener(type, () => end.abort(), { signal });
}
