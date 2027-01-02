/**
 * board HLD §7 Layout: the columns' way to their new places. The board is laid out once, at its final
 * widths; each column then slides from where it stood while its outline goes from its old width to the
 * new one. Only `transform` and `clip-path` are animated: a width would lay out every card on every frame.
 */
interface Box {
  left: number;
  width: number;
}

/** Svelte's `cubicOut`, as the panel's slide has it. */
const EASING = "cubic-bezier(0.33, 1, 0.68, 1)";

const cut = (px: number) => `inset(0 ${px}px 0 0 round var(--sh-radius-lg))`;

const columnsOf = (board: HTMLElement) =>
  [...board.querySelectorAll<HTMLElement>(":scope > [data-col]")].map((el) => ({
    el,
    id: el.dataset["col"] ?? "",
    box: el.getBoundingClientRect(),
  }));

export function createColumnMotion() {
  let before = new Map<string, Box>();
  /** The width each moving column shows right now. */
  let shown = new Map<string, () => number>();
  let stop = () => {};

  return {
    /** Before the DOM changes: remembers where the columns are, also in the middle of a move. */
    capture(board: HTMLElement): void {
      before = new Map(
        columnsOf(board).map(({ id, box }) => [
          id,
          { left: box.left, width: shown.get(id)?.() ?? box.width },
        ]),
      );
    },
    /** After the DOM changed: moves the columns from there. 0 ms, or a board just filled: no motion. */
    play(board: HTMLElement, duration: number): void {
      stop();
      if (duration === 0 || before.size === 0) return;
      const moved = columnsOf(board)
        .map(({ el, id, box }) => {
          const from = before.get(id) ?? { left: box.left, width: 0 };
          return {
            el,
            id,
            dx: from.left - box.left,
            from: from.width,
            to: box.width,
          };
        })
        .filter((m) => Math.abs(m.dx) >= 0.5 || Math.abs(m.from - m.to) >= 0.5);
      if (moved.length === 0) return;

      const timing = { duration, easing: EASING };
      const running: Animation[] = [];
      const shells: HTMLElement[] = [];
      const run = (el: HTMLElement, frames: Keyframe[]) => {
        const a = el.animate(frames, timing);
        running.push(a);
        return a;
      };
      for (const { el, id, dx, from, to } of moved) {
        const narrows = from - to >= 0.5;
        // Also without a way to go: a transformed column is the box its shell is placed in.
        if (narrows || Math.abs(dx) >= 0.5)
          run(el, [
            { transform: `translateX(${dx}px)` },
            { transform: "none" },
          ]);
        let outline: Animation | undefined;
        if (narrows) {
          // The column is narrower already: a shell behind it still has the old width.
          const shell = document.createElement("div");
          shell.className = "shell";
          shell.style.width = `${from}px`;
          el.prepend(shell);
          shells.push(shell);
          outline = run(shell, [
            { clipPath: cut(0) },
            { clipPath: cut(from - to) },
          ]);
        } else if (to - from >= 0.5)
          outline = run(el, [
            { clipPath: cut(to - from) },
            { clipPath: cut(0) },
          ]);
        shown.set(id, () => {
          const p = outline?.effect?.getComputedTiming().progress ?? 1;
          return from + (to - from) * p;
        });
      }
      // Columns on their way stand past the board's new edge, under the sliding panel. A scrolled board keeps its place.
      board.style.overflow = board.scrollLeft > 0 ? "hidden" : "visible";

      const last = running.at(-1);
      stop = () => {
        stop = () => {};
        if (last) last.onfinish = null;
        for (const a of running) a.cancel();
        for (const s of shells) s.remove();
        shown = new Map();
        board.style.overflow = "";
      };
      if (last) last.onfinish = () => stop();
    },
  };
}
