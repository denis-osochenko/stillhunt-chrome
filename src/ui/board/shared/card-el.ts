/** board HLD §7, §8.3: finding a card in the DOM, and following it with the focus. */
import { tick } from "svelte";
import type { BoardController } from "../state/controller.svelte";

/** The board's card element of a row key. */
export const cardEl = (k: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>("[data-key]")].find(
    (e) => e.dataset.key === k,
  );

/** any-status PRD §7: after a change the focus goes to the card, wherever it stands once the board is redrawn. */
export async function focusCard(
  ctl: Pick<BoardController, "board" | "view">,
  key: string,
  part: ".body" | ".more",
): Promise<void> {
  await tick();
  // The last column folds up again, and its strip stands for the card.
  const last = ctl.board.columns.at(-1);
  const folded =
    !ctl.view.lastExpanded && last?.cards.some((c) => c.key === key);
  const target = folded
    ? document.querySelector<HTMLElement>(".strip")
    : cardEl(key)?.querySelector<HTMLElement>(`button${part}`);
  if (!target) return;
  ignoreHeld(target);
  target.focus();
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
