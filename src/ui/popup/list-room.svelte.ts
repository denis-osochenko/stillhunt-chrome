/**
 * any-status HLD §4: the popup takes its full height while the status list is open.
 * The list closes on the press that starts a click elsewhere. Shrinking then would
 * move the button away from the pointer and lose the click, so the height is given
 * back only after the press has ended.
 */
export function createListRoom() {
  let tall = $state(false);
  let open = false;
  let pressed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function shrink(): void {
    clearTimeout(timer);
    if (!open && !pressed) tall = false;
  }

  function press(): void {
    pressed = true;
  }

  function release(): void {
    pressed = false;
    // In a macrotask of its own: mouseup and click come after pointerup.
    if (tall && !open) timer = setTimeout(shrink);
  }

  /** A right press opens the system's menu, and on a Mac its end is never told. */
  function move(e: PointerEvent): void {
    if (pressed && e.buttons === 0) release();
  }

  return {
    get tall() {
      return tall;
    },
    listOpen(value: boolean): void {
      open = value;
      if (value) {
        clearTimeout(timer);
        tall = true;
      } else shrink();
    },
    /** Follows the pointer in `target`, before any element can stop the event. */
    watch(target: Window): () => void {
      target.addEventListener("pointerdown", press, true);
      target.addEventListener("pointerup", release, true);
      target.addEventListener("pointercancel", release, true);
      target.addEventListener("pointermove", move, true);
      return () => {
        clearTimeout(timer);
        target.removeEventListener("pointerdown", press, true);
        target.removeEventListener("pointerup", release, true);
        target.removeEventListener("pointercancel", release, true);
        target.removeEventListener("pointermove", move, true);
      };
    },
  };
}
