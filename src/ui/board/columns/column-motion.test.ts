// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spyAnimate } from "@@/test/helpers/motion";
import { must } from "@@/test/helpers/must";
import { createColumnMotion } from "./column-motion";

type Spy = ReturnType<typeof spyAnimate>;
let board: HTMLElement;
let spy: Spy;

/** Lays the columns out as `id: [left, width]`; a column that is missing is added, the others are removed. */
function layOut(boxes: Record<string, [number, number]>) {
  board.replaceChildren(
    ...Object.entries(boxes).map(([id, [left, width]]) => {
      const el =
        [...board.children].find(
          (e) => (e as HTMLElement).dataset.col === id,
        ) ?? document.createElement("section");
      (el as HTMLElement).dataset.col = id;
      el.getBoundingClientRect = () => ({ left, width }) as DOMRect;
      return el;
    }),
  );
}
const col = (id: string) =>
  must(board.querySelector<HTMLElement>(`[data-col="${id}"]`));
/** The keyframes each element got, by property. */
const framesOf = (el: Element, prop: "transform" | "clipPath") =>
  spy.mock.calls
    .filter((_, i) => spy.mock.contexts[i] === el)
    .map((c) => (c[0] as Keyframe[]).map((k) => k[prop]))
    .filter((f) => f[0] !== undefined);
const finish = () => {
  for (const r of spy.mock.results) {
    const a = r.value as Animation;
    a.onfinish?.call(a, {} as AnimationPlaybackEvent);
  }
};

beforeEach(() => {
  board = document.createElement("main");
  document.body.append(board);
  spy = spyAnimate();
});
afterEach(() => {
  board.remove();
  vi.restoreAllMocks();
});

describe("column motion (board HLD §7 Layout)", () => {
  it("slides a column from its old place", () => {
    const motion = createColumnMotion();
    layOut({ a: [0, 300], b: [310, 300] });
    motion.capture(board);
    layOut({ a: [0, 200], b: [210, 200] });
    motion.play(board, 180);
    expect(framesOf(col("b"), "transform")).toEqual([
      ["translateX(100px)", "none"],
    ]);
  });

  it("narrows the outline of a shrinking column from its old width", () => {
    const motion = createColumnMotion();
    layOut({ a: [0, 300] });
    motion.capture(board);
    layOut({ a: [0, 200] });
    motion.play(board, 180);
    const shell = must(col("a").querySelector<HTMLElement>(".shell"));
    expect(shell.style.width).toBe("300px");
    expect(framesOf(shell, "clipPath")[0]?.[1]).toContain("inset(0 100px 0 0");
  });

  it("holds the outline in a column that narrows without moving", () => {
    const motion = createColumnMotion();
    layOut({ a: [0, 300] });
    motion.capture(board);
    layOut({ a: [0, 200] });
    motion.play(board, 180);
    // Its transform makes the column the box the shell is placed in.
    expect(framesOf(col("a"), "transform")).toEqual([
      ["translateX(0px)", "none"],
    ]);
  });

  it("widens the outline of a growing column from its old width", () => {
    const motion = createColumnMotion();
    layOut({ a: [0, 48] });
    motion.capture(board);
    layOut({ a: [0, 300] });
    motion.play(board, 180);
    expect(col("a").querySelector(".shell")).toBeNull();
    expect(framesOf(col("a"), "clipPath")[0]?.[0]).toContain(
      "inset(0 252px 0 0",
    );
  });

  it("only animates properties that need no layout", () => {
    const motion = createColumnMotion();
    layOut({ a: [0, 300], b: [310, 48] });
    motion.capture(board);
    layOut({ a: [0, 200], b: [210, 148] });
    motion.play(board, 180);
    const props = spy.mock.calls.flatMap((c) =>
      (c[0] as Keyframe[]).flatMap((k) => Object.keys(k)),
    );
    expect(new Set(props)).toEqual(new Set(["transform", "clipPath"]));
  });

  it("shows the columns past the board's new edge meanwhile, and cleans up at the end", () => {
    const motion = createColumnMotion();
    layOut({ a: [0, 300] });
    motion.capture(board);
    layOut({ a: [0, 200] });
    motion.play(board, 180);
    expect(board.style.overflow).toBe("visible");
    finish();
    expect(board.style.overflow).toBe("");
    expect(board.querySelector(".shell")).toBeNull();
  });

  it("keeps the place of a board that is scrolled sideways", () => {
    const motion = createColumnMotion();
    layOut({ a: [0, 300] });
    motion.capture(board);
    layOut({ a: [0, 200] });
    Object.defineProperty(board, "scrollLeft", { value: 40 });
    motion.play(board, 180);
    expect(board.style.overflow).toBe("hidden");
  });

  it("a second change goes on from the width shown, and leaves one outline", () => {
    const motion = createColumnMotion();
    layOut({ a: [0, 300] });
    motion.capture(board);
    layOut({ a: [0, 200] });
    motion.play(board, 180);
    for (const r of spy.mock.results)
      (r.value as Animation).effect = {
        getComputedTiming: () => ({ progress: 0.5 }),
      } as unknown as AnimationEffect;
    motion.capture(board);
    layOut({ a: [0, 300] });
    spy.mockClear();
    motion.play(board, 180);
    expect(framesOf(col("a"), "clipPath")[0]?.[0]).toContain(
      "inset(0 50px 0 0",
    );
    expect(board.querySelectorAll(".shell")).toHaveLength(0);
  });

  it("a column that was not there grows at its place", () => {
    const motion = createColumnMotion();
    layOut({ b: [0, 300] });
    motion.capture(board);
    layOut({ a: [0, 100], b: [110, 190] });
    motion.play(board, 180);
    expect(framesOf(col("a"), "transform")).toEqual([]);
    expect(framesOf(col("a"), "clipPath")[0]?.[0]).toContain(
      "inset(0 100px 0 0",
    );
  });

  it("does nothing on the first load, without a change, and with no duration", () => {
    const motion = createColumnMotion();
    motion.capture(board);
    layOut({ a: [0, 300] });
    motion.play(board, 180);
    motion.capture(board);
    motion.play(board, 180);
    layOut({ a: [0, 200] });
    motion.play(board, 0);
    expect(spy).not.toHaveBeenCalled();
    expect(board.style.overflow).toBe("");
  });
});
