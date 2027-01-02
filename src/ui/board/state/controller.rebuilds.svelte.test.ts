// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  controllerRow,
  controllerRows,
  controllerSnap,
  createControllerSetup,
  DAY,
  done,
  GLOBEX,
  NOON,
  transition,
} from "@@/test/helpers/board";
import { must } from "@@/test/helpers/must";

const { setup, destroyAll } = createControllerSetup();

beforeEach(() => {
  vi.useFakeTimers();
  fakeBrowser.reset();
});
afterEach(() => {
  destroyAll();
  vi.useRealTimers();
});

describe("what a redraw replaces (board HLD §7 Responsiveness)", () => {
  it("a re-read with the same content leaves the board as it is", async () => {
    const t = setup();
    await t.ctl.init();
    const before = t.ctl.board;
    t.state.server = controllerSnap(controllerRows(), { loadedAt: NOON + 1 });
    await t.ctl.refresh();
    expect(t.ctl.snapshot?.loadedAt).toBe(NOON + 1);
    expect(t.ctl.board).toBe(before);
  });

  it("a move replaces the moved card only", async () => {
    const t = setup({
      server: controllerSnap([
        ...controllerRows(),
        controllerRow("Initech", ["Applied"], 4),
      ]),
      handlers: {
        "tracker.setStatus": () => done(transition("Offer", "Applied")),
      },
    });
    await t.ctl.init();
    const cards = () =>
      new Map(
        t.ctl.board.columns.flatMap((c) => c.cards).map((c) => [c.company, c]),
      );
    const before = cards();
    const moved = t.ctl.move(GLOBEX, "Offer");
    expect(t.col("Offer")).toEqual(["Globex"]);
    for (const name of ["Acme", "Initech"])
      expect(must(cards().get(name))).toBe(before.get(name));
    await moved;
  });

  it("a new day still gives the cards their new age", async () => {
    let now = NOON;
    const t = setup({ now: () => now });
    await t.ctl.init();
    const age = () =>
      t.ctl.board.columns.flatMap((c) => c.cards).map((c) => c.ageDays);
    const before = age();
    now = NOON + DAY;
    await vi.advanceTimersByTimeAsync(DAY);
    expect(age()).toEqual(before.map((a) => must(a) + 1));
  });
});
