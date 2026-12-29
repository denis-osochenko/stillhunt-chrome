/**
 * Runs work once the mouse button is up. Leaving a field can add or remove a line of
 * text; done between press and release, that would move the button away from under the
 * pointer, and the click would be lost.
 */
export function createAfterPress(
  target: Pick<Window, "addEventListener" | "removeEventListener"> = window,
) {
  let pressed = false;
  let waiting: (() => void)[] = [];

  function flush(): void {
    const run = waiting;
    waiting = [];
    for (const fn of run) fn();
  }
  function end(): void {
    pressed = false;
    flush();
  }
  const down = (e: Event) => {
    // The menu of the right button swallows its release, and it clicks nothing.
    if ((e as PointerEvent).button === 0) pressed = true;
  };
  // The click follows the release in the same task or the next one.
  const up = () => void setTimeout(end);
  // A release can be missed: outside the window, or in a list or a menu of the browser.
  const missed = () => {
    if (pressed) end();
  };
  const events = {
    pointerdown: down,
    pointerup: up,
    pointercancel: up,
    dragend: up,
    pointermove: (e: Event) => {
      if ((e as PointerEvent).buttons === 0) missed();
    },
    keydown: missed,
    blur: (e: Event) => {
      // Of the window; a field's own blur passes here too.
      if (e.target === target) missed();
    },
  };
  for (const [name, fn] of Object.entries(events))
    target.addEventListener(name, fn, { capture: true });

  return {
    run(fn: () => void): void {
      if (pressed) waiting.push(fn);
      else fn();
    },
    /** Runs what waits, without the release. */
    now: flush,
    destroy(): void {
      for (const [name, fn] of Object.entries(events))
        target.removeEventListener(name, fn, { capture: true });
    },
  };
}
