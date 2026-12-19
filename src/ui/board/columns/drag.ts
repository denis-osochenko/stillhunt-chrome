import type { BoardController } from "../state/controller.svelte";

/**
 * board HLD §7 Drag: the drag helpers of a card. The edge auto-scroll itself is `edge-scroll.ts`,
 * wired on the board's `dragover`.
 */

/**
 * Starts the drag of the card `el`: the key goes into `text/plain`, the ghost is the card itself, and
 * the columns switch to their zones one tick later. Chrome cancels a drag whose source changes in the
 * `dragstart` handler itself, so `ctl.drag` is set from a timer. Returns the cancel function: it
 * clears the timer and `ctl.drag`; call it on `dragend`. Esc and a drag ended anywhere also cancel
 * it, through listeners that live until the drag ends.
 */
export function beginDrag(
  e: DragEvent,
  el: HTMLElement,
  key: string,
  ctl: BoardController,
): () => void {
  const dt = e.dataTransfer;
  if (dt !== null) {
    dt.setData("text/plain", key);
    dt.effectAllowed = "move";
    dt.setDragImage?.(el, 16, 16);
  }
  let done = false;
  const timer = setTimeout(() => {
    if (!done) ctl.drag = { key };
  }, 0);
  const onKey = (k: KeyboardEvent) => {
    if (k.key === "Escape") cancel();
  };
  const cancel = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("dragend", cancel, true);
    document.removeEventListener("drop", cancel);
    if (ctl.drag?.key === key) ctl.drag = null;
  };
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("dragend", cancel, true);
  // A drop on a zone is handled by the zone (bubbling, before this one); any other drop ends the drag.
  document.addEventListener("drop", cancel);
  return cancel;
}

/** Marks a zone as a drop target: `dragover` must be cancelled for `drop` to fire. */
export function allowDrop(e: DragEvent): void {
  e.preventDefault();
  if (e.dataTransfer !== null) e.dataTransfer.dropEffect = "move";
}
