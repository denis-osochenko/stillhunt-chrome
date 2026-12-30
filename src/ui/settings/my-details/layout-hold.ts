/** Layout changes wait for the pointer: a button that moves under it loses the click (my-details LLD §8.2). */
export function createLayoutHold() {
  let pointerDown = false;
  let held: Array<() => void> = [];

  return {
    settle(change: () => void): void {
      if (pointerDown) held.push(change);
      else change();
    },
    /** The pointer went down, or its click is over. */
    pointer(down: boolean): void {
      pointerDown = down;
      if (down) return;
      const changes = held;
      held = [];
      for (const change of changes) change();
    },
  };
}
