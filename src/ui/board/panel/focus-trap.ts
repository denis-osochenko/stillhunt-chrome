/** board HLD §7: keeping focus and outside presses inside the panel. */

/** A press on the board's own background closes the panel; inside it, on a card, in the header or with a menu or dialog above it, it does not (PRD §7.3). */
export function pressCloses(
  target: EventTarget | null,
  panel: Element | undefined,
): boolean {
  if (!(target instanceof Element) || panel?.contains(target) === true)
    return false;
  if (target.closest("main.board") === null) return false;
  if (target.closest("[data-key]") !== null) return false;
  return !layerAbove();
}

/** Guard for pointer presses outside the panel: with a menu, a dialog or the open date filter above it, the press is theirs (Esc uses claimEscape instead). */
export function layerAbove(): boolean {
  return (
    document.querySelector(
      '[role="menu"], dialog[open], [aria-haspopup="dialog"][aria-expanded="true"]',
    ) !== null
  );
}

const FOCUSABLE =
  'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Tab and Shift+Tab wrap inside the panel (board HLD §7). */
export function trapTab(e: KeyboardEvent, root: HTMLElement): void {
  if (e.key !== "Tab") return;
  const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const first = items[0];
  const last = items[items.length - 1];
  if (first === undefined || last === undefined) return;
  const at = document.activeElement;
  if (e.shiftKey && (at === first || at === root)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && at === last) {
    e.preventDefault();
    first.focus();
  }
}
