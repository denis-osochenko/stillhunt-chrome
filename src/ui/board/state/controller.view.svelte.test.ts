// @vitest-environment happy-dom
import { types } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  controllerRow,
  controllerRows,
  controllerSnap,
  createControllerSetup,
  DAY,
  done,
  failed,
  flush,
  GLOBEX,
  NOON,
  queued,
  transition,
} from "@@/test/helpers/board";
import { STORAGE_KEYS } from "@/platform/storage";
import type { FailedWrite } from "@/service/contract/snapshot";
import { rowKey } from "@/tracker/keys";

const { setup, destroyAll } = createControllerSetup();

beforeEach(() => {
  vi.useFakeTimers();
  fakeBrowser.reset();
});
afterEach(() => {
  destroyAll();
  vi.useRealTimers();
});

describe("toasts (board HLD §7: one at a time)", () => {
  const f = (id: string, company: string): FailedWrite => ({
    id,
    type: "setStatus",
    key: rowKey(company, ""),
    company,
    error: { code: "Forbidden", message: "nope" },
    at: 1,
  });

  it("leaves a failed change of My details to Settings: no toast, no acknowledgement", async () => {
    const t = setup();
    await t.ctl.init();
    const detail: FailedWrite = {
      ...f("d1", ""),
      type: "changeDetail",
      key: "GitHub",
    };
    t.push(controllerSnap(controllerRows(), { failed: [detail] }));
    expect(t.ctl.toasts).toHaveLength(0);
    expect(t.calls("tracker.ackFailed")).toEqual([]);
    t.push(
      controllerSnap(controllerRows(), { failed: [f("f1", "Acme"), detail] }),
    );
    expect(t.ctl.toasts).toHaveLength(1);
    expect(t.calls("tracker.ackFailed")).toEqual([{ ids: ["f1"] }]);
  });

  it("several failed writes from one push are shown in turn, 8 s each", async () => {
    const t = setup();
    await t.ctl.init();
    t.push(
      controllerSnap(controllerRows(), {
        failed: [f("f2", "Globex"), f("f1", "Acme")],
      }),
    );
    expect(t.ctl.toasts).toHaveLength(2);
    expect(t.ctl.toast?.text).toContain("A change to Acme");
    expect(t.calls("tracker.ackFailed")).toEqual([{ ids: ["f2", "f1"] }]);
    vi.advanceTimersByTime(7999);
    expect(t.ctl.toast?.text).toContain("Acme");
    vi.advanceTimersByTime(1);
    expect(t.ctl.toast?.text).toContain("A change to Globex");
    vi.advanceTimersByTime(7999);
    expect(t.ctl.toast).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(t.ctl.toast).toBeNull();
  });

  it("a move message waits behind a visible failure message, then runs", async () => {
    const t = setup({
      handlers: {
        "tracker.setStatus": () => done(transition("Rejected", "Applied")),
      },
    });
    await t.ctl.init();
    t.push(controllerSnap(controllerRows(), { failed: [f("f1", "Acme")] }));
    await t.ctl.move(GLOBEX, "Rejected");
    expect(t.ctl.toast?.text).toContain("A change to Acme");
    expect(t.ctl.toasts).toHaveLength(2);
    vi.advanceTimersByTime(8000);
    expect(t.ctl.toast?.text).toBe("Moved Globex to Rejected");
  });
});

describe("view state", () => {
  it("is read on init and persisted on change (the search text is not)", async () => {
    await fakeBrowser.storage.local.set({
      [STORAGE_KEYS.board]: {
        date: { kind: "stale" },
        statuses: ["Applied"],
        lastExpanded: true,
      },
    });
    const t = setup();
    await t.ctl.init();
    expect(t.ctl.view).toEqual({
      query: "",
      date: { kind: "stale" },
      statuses: ["Applied"],
      lastExpanded: true,
    });
    t.ctl.setView({ query: "acme", lastExpanded: false });
    await flush();
    const stored = (await fakeBrowser.storage.local.get(STORAGE_KEYS.board))[
      STORAGE_KEYS.board
    ];
    expect(stored).toEqual({
      date: { kind: "stale" },
      statuses: ["Applied"],
      lastExpanded: false,
    });
    t.ctl.setView({ statuses: [] });
    await flush();
    const after = (await fakeBrowser.storage.local.get(STORAGE_KEYS.board))[
      STORAGE_KEYS.board
    ];
    expect(after).toMatchObject({ statuses: [] });
    expect(t.ctl.view.query).toBe("acme");
  });

  it("holds plain objects, no Svelte proxy reaches chrome.storage", async () => {
    const t = setup();
    await t.ctl.init();
    t.ctl.setView({ date: { kind: "stale" } });
    expect(types.isProxy(t.ctl.view)).toBe(false);
    expect(types.isProxy(t.ctl.view.date)).toBe(false);
  });
});

describe("freshness and notice", () => {
  it("loads on init, refresh and after more than 30 s hidden", async () => {
    const t = setup();
    await t.ctl.init();
    expect(t.calls("tracker.load")).toHaveLength(1);
    await t.ctl.refresh();
    expect(t.calls("tracker.refresh")).toHaveLength(1);
    expect(t.calls("tracker.load")).toHaveLength(1);
    const vis = (v: "hidden" | "visible") => {
      Object.defineProperty(document, "visibilityState", {
        value: v,
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    vis("hidden");
    t.state.now = () => NOON + 10_000;
    vis("visible");
    await flush();
    expect(t.calls("tracker.load")).toHaveLength(1);
    vis("hidden");
    t.state.now = () => NOON + 60_000;
    vis("visible");
    await flush();
    expect(t.calls("tracker.load")).toHaveLength(2);
    t.ctl.destroy();
  });

  it("a pushed snapshot shows at once", async () => {
    const t = setup();
    await t.ctl.init();
    t.push(
      controllerSnap(
        [
          controllerRow("Acme", ["Saved"], 2),
          controllerRow("Zed", ["Offer"], 3),
        ],
        {
          loadedAt: NOON + 1,
        },
      ),
    );
    expect(t.col("Offer")).toEqual(["Zed"]);
  });

  it("notice follows the snapshot", async () => {
    const t = setup({
      server: controllerSnap(controllerRows(), {
        pendingWrites: 2,
        waitingWrites: 2,
      }),
    });
    await t.ctl.init();
    expect(t.ctl.notice?.kind).toBe("pending");
  });

  it("added() highlights the new card for 2 s and re-reads", async () => {
    const t = setup();
    await t.ctl.init();
    const loads = t.calls("tracker.load").length;
    await t.ctl.added(done({}) as never, { key: "newco" });
    expect(t.ctl.highlight).toBe("newco");
    expect(t.calls("tracker.load").length).toBe(loads + 1);
    vi.advanceTimersByTime(2000);
    expect(t.ctl.highlight).toBeNull();
    await t.ctl.added(failed("Duplicate", "d") as never, { key: "x" });
    expect(t.ctl.highlight).toBeNull();
  });
});

describe("review focus", () => {
  it("move after a waiting company edit uses the new key", async () => {
    const newKey = rowKey("Globex Inc", "");
    const s = controllerSnap(controllerRows(), {
      pending: [
        {
          id: "e1",
          type: "updateCells",
          key: GLOBEX,
          changes: { Company: "Globex Inc" },
          attempts: 1,
        },
      ],
      pendingWrites: 1,
    });
    const t = setup({
      server: s,
      handlers: { "tracker.setStatus": () => queued("q2") },
    });
    await t.ctl.init();
    const card = t.ctl.board.columns
      .flatMap((c) => c.cards)
      .find((c) => c.company === "Globex Inc");
    expect(card?.key).toBe(newKey);
    await t.ctl.move(newKey, "Rejected");
    expect(t.calls("tracker.setStatus")[0]).toMatchObject({
      ref: { key: newKey, rowNumber: 3 },
      label: "Rejected",
      expected: ["Applied"],
    });
  });

  it("move of a vanished row returns the card", async () => {
    const t = setup({
      handlers: {
        "tracker.setStatus": () =>
          failed("RowNotFound", "That job is no longer in the sheet."),
      },
    });
    await t.ctl.init();
    await t.ctl.move(GLOBEX, "Rejected");
    expect(t.col("Applied")).toEqual(["Globex"]);
    expect(t.col("Closed")).toEqual([]);
    expect(t.ctl.toasts[0]).toMatchObject({
      text: "That job is no longer in the sheet.",
      undo: false,
    });
  });

  it("today follows the clock on refresh and visibility", async () => {
    // Updated on 2026-12-05; stale after 14 days: stale on 2026-12-19, not on 12-18.
    const old = [
      controllerRow("Acme", ["Applied"], 2, { updatedOn: "2026-12-05" }),
    ];
    const t = setup({ server: controllerSnap(old) });
    await t.ctl.init();
    t.ctl.setView({ date: { kind: "stale" } });
    expect(t.ctl.board.visible).toBe(0);
    t.state.now = () => NOON + DAY; // the board was left open past midnight
    await t.ctl.refresh();
    expect(t.ctl.board.visible).toBe(1);

    // Visibility alone (hidden < 30 s: no load) also recomputes today.
    const u = setup({ server: controllerSnap(old) });
    await u.ctl.init();
    u.ctl.setView({ date: { kind: "stale" } });
    expect(u.ctl.board.visible).toBe(0);
    Object.defineProperty(document, "visibilityState", {
      value: "hidden",
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    u.state.now = () => NOON + DAY;
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(u.ctl.board.visible).toBe(1);
    u.ctl.destroy();
  });
});

describe("destroy during init", () => {
  it("never subscribes, listens or loads once destroyed", async () => {
    const t = setup();
    const add = vi.spyOn(document, "addEventListener");
    const p = t.ctl.init();
    t.ctl.destroy();
    await p;
    expect(t.calls("tracker.load")).toHaveLength(0);
    expect(add.mock.calls.filter((c) => c[0] === "visibilitychange")).toEqual(
      [],
    );
    expect(t.ctl.snapshot).toBeNull();
    add.mockRestore();
  });

  it("keeps the first load's error until a load succeeds", async () => {
    let fail = true;
    const t = setup({
      handlers: {
        "tracker.load": () => {
          if (fail) throw { code: "Offline", message: "x" };
          return t.state.server;
        },
      },
    });
    await t.ctl.init();
    expect(t.ctl.loadError).not.toBeNull();
    fail = false;
    await t.ctl.refresh();
    expect(t.ctl.loadError).toBeNull();
    expect(t.ctl.snapshot).not.toBeNull();
  });
});

describe("day tick and opened counter", () => {
  const TO_MIDNIGHT = Date.UTC(2026, 11, 18, 23, 59, 30);

  it("today follows midnight", async () => {
    const t = setup({
      server: controllerSnap([
        controllerRow("Acme", ["Saved"], 2, { updatedOn: "2026-12-18" }),
        controllerRow("Globex", ["Applied"], 3),
      ]),
    });
    let elapsed = 0;
    t.state.now = () => TO_MIDNIGHT + elapsed;
    const advance = (ms: number) => {
      elapsed += ms;
      vi.advanceTimersByTime(ms);
    };
    const ageOf = (c: string) =>
      t.ctl.board.columns.flatMap((x) => x.cards).find((x) => x.company === c)
        ?.ageDays;
    await t.ctl.init();
    expect(t.ctl.today).toBe("2026-12-18");
    expect(ageOf("Acme")).toBe(0);
    advance(31_000);
    expect(t.ctl.today).toBe("2026-12-19");
    expect(ageOf("Acme")).toBe(1);
    advance(DAY);
    expect(t.ctl.today).toBe("2026-12-20");
    expect(ageOf("Acme")).toBe(2);
    t.ctl.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("opened changes on opening another card, not on a rename", async () => {
    const t = setup();
    await t.ctl.init();
    expect(t.ctl.opened).toBe(0);
    t.ctl.selected = GLOBEX;
    expect(t.ctl.opened).toBe(1);
    t.ctl.selected = GLOBEX;
    expect(t.ctl.opened).toBe(1);
    t.ctl.selected = null;
    expect(t.ctl.opened).toBe(1);
    t.ctl.selected = rowKey("Acme", "");
    expect(t.ctl.opened).toBe(2);
    t.handlers["tracker.updateCells"] = () => done();
    await t.ctl.edit(rowKey("Acme", ""), "Company", "Acme Inc");
    expect(t.ctl.selected).toBe(rowKey("Acme Inc", ""));
    expect(t.ctl.opened).toBe(2);
  });
});
