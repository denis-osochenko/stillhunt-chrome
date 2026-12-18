// @vitest-environment happy-dom
import { types } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { STORAGE_KEYS } from "../../platform/storage";
import type {
  FailedWrite,
  PendingWrite,
  TrackerSnapshot,
} from "../../service/snapshot";
import { SEED_CATEGORIES } from "../../tracker/categories";
import { rowKey } from "../../tracker/keys";
import { SEED_LABELS } from "../../tracker/labels";
import { SEED_SETTINGS } from "../../tracker/settings";
import type { TrackerRow } from "../../tracker/types";
import type { Services } from "../services";
import { VALIDATORS } from "../../service/validate";
import { createBoard } from "./controller.svelte";

const DAY = 86_400_000;
const NOON = Date.UTC(2026, 11, 18, 12, 0);

function row(
  company: string,
  status: string[],
  n: number,
  over: Partial<TrackerRow> = {},
): TrackerRow {
  return {
    ref: { key: rowKey(company, ""), rowNumber: n },
    company,
    title: "",
    status,
    updatedOn: "2026-12-17",
    notes: "n",
    extra: {},
    ...over,
  };
}

function snap(
  rows: TrackerRow[],
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot {
  return {
    backend: "memory",
    source: { name: "Jobs", id: "s1" },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: [...SEED_LABELS],
      categories: [...SEED_CATEGORIES],
      settings: { ...SEED_SETTINGS },
    },
    rows,
    unknownLabels: [],
    readOnly: false,
    loadedAt: NOON,
    stale: false,
    pendingWrites: 0,
    ...over,
  };
}

const rows = () => [row("Acme", ["Saved"], 2), row("Globex", ["Applied"], 3)];
const done = (result: unknown = {}) => ({ status: "done", result });
const failed = (
  code: string,
  message: string,
  current?: Record<string, string>,
) => ({
  status: "failed",
  error: { code, message, ...(current ? { current } : {}) },
});
const queued = (id = "q1") => ({
  status: "queued",
  id,
  error: { code: "Offline", message: "offline" },
});
const transition = (newCell: string, previousCell: string) => ({
  ref: { key: rowKey("Globex", ""), rowNumber: 2 },
  transition: {
    changed: true,
    newCell,
    updatedOn: "2026-12-18",
    undo: { kind: "restore", previousCell },
  },
});
const pend = (over: Partial<PendingWrite> & { id: string }): PendingWrite =>
  ({
    type: "setStatus",
    key: rowKey("Globex", ""),
    label: "Rejected",
    attempts: 0,
    ...over,
  }) as PendingWrite;

type Handler = (params: never) => unknown;

const made: Array<{ destroy(): void }> = [];

function setup(
  opts: {
    server?: TrackerSnapshot;
    handlers?: Record<string, Handler>;
    now?: () => number;
  } = {},
) {
  const state = {
    server: opts.server ?? snap(rows()),
    now: opts.now ?? (() => NOON),
  };
  let push: (s: TrackerSnapshot) => void = () => {};
  const handlers: Record<string, Handler> = {
    "tracker.load": () => state.server,
    "tracker.refresh": () => state.server,
    "tracker.ackFailed": () => undefined,
    ...opts.handlers,
  };
  const rpc = vi.fn(async (method: string, params: never) => {
    const h = handlers[method];
    if (!h) throw new Error(`unexpected rpc ${method}`);
    return h(params);
  });
  const services = {
    rpc,
    snapshots: {
      read: vi.fn(async () => state.server),
      subscribe: vi.fn((cb: (s: TrackerSnapshot) => void) => {
        push = cb;
        return () => {};
      }),
    },
  } as unknown as Services;
  const ctl = createBoard(services, { now: () => state.now() });
  made.push(ctl);
  const calls = (m: string) =>
    rpc.mock.calls
      .filter((c) => c[0] === m)
      .map((c) => c[1] as never as Record<string, unknown>);
  const col = (id: string) =>
    ctl.board.columns.find((c) => c.id === id)?.cards.map((c) => c.company) ??
    [];
  return {
    ctl,
    state,
    rpc,
    handlers,
    push: (s: TrackerSnapshot) => push(s),
    calls,
    col,
  };
}

const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
  fakeBrowser.reset();
});
afterEach(() => {
  for (const c of made.splice(0)) c.destroy();
  vi.useRealTimers();
});

const GLOBEX = rowKey("Globex", "");

describe("move", () => {
  it("a card waiting to be inserted moves with a ref the worker accepts", async () => {
    const t = setup({
      handlers: { "tracker.setStatus": () => queued("q2") },
    });
    t.state.server = snap(rows(), {
      pending: [
        {
          id: "q1",
          type: "insertRow",
          key: rowKey("Newco", "Dev"),
          attempts: 0,
          fields: { company: "Newco", title: "Dev" },
        } as PendingWrite,
      ],
      pendingWrites: 1,
    });
    await t.ctl.init();
    await t.ctl.move(rowKey("Newco", "Dev"), "Applied");
    const [call] = t.calls("tracker.setStatus");
    expect(call).toMatchObject({ ref: { rowNumber: 0 } });
    expect(() => VALIDATORS["tracker.setStatus"](call)).not.toThrow();
  });

  it("done: the card moves, Undo toast for 8 s, the tracker is re-read", async () => {
    const t = setup({
      handlers: {
        "tracker.setStatus": () => done(transition("Rejected", "Applied")),
      },
    });
    await t.ctl.init();
    t.state.server = snap([
      row("Acme", ["Saved"], 2),
      row("Globex", ["Rejected"], 2, { updatedOn: "2026-12-18" }),
    ]);
    const loads = t.calls("tracker.load").length;
    await t.ctl.move(GLOBEX, "Rejected");
    expect(t.calls("tracker.setStatus")).toEqual([
      {
        ref: { key: GLOBEX, rowNumber: 3 },
        label: "Rejected",
        expected: ["Applied"],
      },
    ]);
    expect(t.col("Closed")).toEqual(["Globex"]);
    expect(t.ctl.toasts).toHaveLength(1);
    expect(t.ctl.toasts[0]).toMatchObject({
      text: "Moved Globex to Rejected",
      undo: true,
    });
    expect(t.calls("tracker.load").length).toBe(loads + 1);
    vi.advanceTimersByTime(8000);
    expect(t.ctl.toasts).toHaveLength(0);
  });

  it("queued: the card stays moved and shows Undo", async () => {
    const t = setup({ handlers: { "tracker.setStatus": () => queued("q1") } });
    await t.ctl.init();
    // As the service does: the entry is in the stored snapshot by the time of the re-read.
    t.state.server = snap(rows(), {
      pending: [pend({ id: "q1" })],
      pendingWrites: 1,
    });
    await t.ctl.move(GLOBEX, "Rejected");
    expect(t.col("Closed")).toEqual(["Globex"]);
    expect(t.ctl.toasts[0]).toMatchObject({
      text: "Moved Globex to Rejected",
      undo: true,
    });
  });

  it("failed: the card returns with the reason", async () => {
    const t = setup({
      handlers: { "tracker.setStatus": () => failed("Forbidden", "nope") },
    });
    await t.ctl.init();
    await t.ctl.move(GLOBEX, "Rejected");
    expect(t.col("Applied")).toEqual(["Globex"]);
    expect(t.col("Closed")).toEqual([]);
    expect(t.ctl.toasts[0]?.undo).toBe(false);
    expect(t.ctl.toasts[0]?.text).toContain("Google refused access");
  });

  it("conflict: the card returns with the PRD message and the tracker is re-read", async () => {
    const t = setup({
      handlers: { "tracker.setStatus": () => failed("Conflict", "changed") },
    });
    await t.ctl.init();
    const loads = t.calls("tracker.load").length;
    await t.ctl.move(GLOBEX, "Rejected");
    expect(t.col("Applied")).toEqual(["Globex"]);
    expect(t.ctl.toasts[0]?.text).toBe(
      "Globex changed in the sheet. Showing its current status.",
    );
    expect(t.calls("tracker.load").length).toBe(loads + 1);
  });

  it("an rpc that throws returns the card too", async () => {
    const t = setup({
      handlers: {
        "tracker.setStatus": () => {
          throw Object.assign(new Error("boom"), { code: "Offline" });
        },
      },
    });
    await t.ctl.init();
    await t.ctl.move(GLOBEX, "Rejected");
    expect(t.col("Applied")).toEqual(["Globex"]);
    expect(t.ctl.toasts[0]?.text).toContain("Can't reach Google");
  });

  it("in-flight to pending hand-over keeps the card moved the whole time", async () => {
    let release: (s: TrackerSnapshot) => void = () => {};
    const t = setup({ handlers: { "tracker.setStatus": () => queued("q9") } });
    await t.ctl.init();
    // The next load is slow: the card must not flicker back while it runs.
    t.handlers["tracker.load"] = () =>
      new Promise<TrackerSnapshot>((r) => (release = r));
    const moving = t.ctl.move(GLOBEX, "Rejected");
    expect(t.col("Closed")).toEqual(["Globex"]); // in flight, before any answer
    await flush();
    expect(t.col("Closed")).toEqual(["Globex"]); // answered queued, snapshot not yet stored
    release(snap(rows(), { pending: [pend({ id: "q9" })], pendingWrites: 1 }));
    await moving;
    expect(t.col("Closed")).toEqual(["Globex"]); // the stored entry took over
    expect(
      t.ctl.board.columns.find((c) => c.id === "Closed")?.cards[0]?.pending,
    ).toBe("saving");
  });

  it("selected stays on the moved card's key", async () => {
    const t = setup({
      handlers: {
        "tracker.setStatus": () => done(transition("Rejected", "Applied")),
      },
    });
    await t.ctl.init();
    t.ctl.selected = GLOBEX;
    await t.ctl.move(GLOBEX, "Rejected");
    expect(t.ctl.selected).toBe(GLOBEX);
  });
});

describe("move onto the current label", () => {
  it("does nothing: no rpc, no message", async () => {
    const t = setup();
    await t.ctl.init();
    await t.ctl.move(GLOBEX, "applied");
    expect(t.calls("tracker.setStatus")).toEqual([]);
    expect(t.ctl.toasts).toHaveLength(0);
    expect(t.col("Applied")).toEqual(["Globex"]);
  });
});

describe("Undo", () => {
  it("of a saved move sends undoStatus with the pre-move updatedOn", async () => {
    const t = setup({
      handlers: {
        "tracker.setStatus": () => done(transition("Rejected", "Applied")),
        "tracker.undoStatus": () => done({}),
      },
    });
    await t.ctl.init();
    t.state.server = snap([
      row("Globex", ["Rejected"], 2, { updatedOn: "2026-12-18" }),
      row("Acme", ["Saved"], 3),
    ]);
    await t.ctl.move(GLOBEX, "Rejected");
    await t.ctl.undo();
    expect(t.calls("tracker.undoStatus")).toEqual([
      {
        ref: { key: GLOBEX, rowNumber: 2 },
        undo: { kind: "restore", previousCell: "Applied" },
        updatedOn: "2026-12-17",
        expected: ["Rejected"],
      },
    ]);
    expect(t.ctl.toasts).toHaveLength(0);
  });

  it("of a waiting move cancels the entry and the card returns", async () => {
    const t = setup({
      handlers: {
        "tracker.setStatus": () => queued("q1"),
        "tracker.cancelPending": () => "cancelled",
      },
    });
    await t.ctl.init();
    await t.ctl.move(GLOBEX, "Rejected");
    // The service now holds the entry.
    t.state.server = snap(rows(), {
      pending: [pend({ id: "q1" })],
      pendingWrites: 1,
    });
    await t.ctl.refresh();
    expect(t.col("Closed")).toEqual(["Globex"]);
    await t.ctl.undo();
    expect(t.calls("tracker.cancelPending")).toEqual([{ id: "q1" }]);
    expect(t.calls("tracker.undoStatus")).toEqual([]);
    expect(t.col("Applied")).toEqual(["Globex"]);
  });

  it("falls back to undoStatus with a restore record on notFound", async () => {
    const t = setup({
      handlers: {
        "tracker.setStatus": () => queued("q1"),
        "tracker.cancelPending": () => "notFound",
        "tracker.undoStatus": () => done({}),
      },
    });
    await t.ctl.init();
    await t.ctl.move(GLOBEX, "Rejected");
    await t.ctl.undo();
    expect(t.calls("tracker.cancelPending")).toEqual([{ id: "q1" }]);
    expect(t.calls("tracker.undoStatus")).toEqual([
      {
        ref: { key: GLOBEX, rowNumber: 3 },
        undo: { kind: "restore", previousCell: "Applied" },
        updatedOn: "2026-12-17",
        expected: ["Rejected"],
      },
    ]);
  });

  it("does nothing once the move's message timed out", async () => {
    const t = setup({
      handlers: {
        "tracker.setStatus": () => done(transition("Rejected", "Applied")),
        "tracker.undoStatus": () => done({}),
        "tracker.cancelPending": () => "cancelled",
      },
    });
    await t.ctl.init();
    await t.ctl.move(GLOBEX, "Rejected");
    vi.advanceTimersByTime(8000);
    await t.ctl.undo();
    expect(t.calls("tracker.undoStatus")).toEqual([]);
    expect(t.calls("tracker.cancelPending")).toEqual([]);
  });

  it("does nothing once the queued move's message timed out", async () => {
    const t = setup({
      handlers: {
        "tracker.setStatus": () => queued("q1"),
        "tracker.undoStatus": () => done({}),
        "tracker.cancelPending": () => "cancelled",
      },
    });
    await t.ctl.init();
    await t.ctl.move(GLOBEX, "Rejected");
    vi.advanceTimersByTime(8000);
    await t.ctl.undo();
    expect(t.calls("tracker.undoStatus")).toEqual([]);
    expect(t.calls("tracker.cancelPending")).toEqual([]);
  });

  it("does nothing once the message was dismissed", async () => {
    const t = setup({
      handlers: {
        "tracker.setStatus": () => done(transition("Rejected", "Applied")),
        "tracker.undoStatus": () => done({}),
      },
    });
    await t.ctl.init();
    await t.ctl.move(GLOBEX, "Rejected");
    t.ctl.dismiss(t.ctl.toasts[0]?.id ?? -1);
    await t.ctl.undo();
    expect(t.calls("tracker.undoStatus")).toEqual([]);
  });

  it("does nothing without a move to undo", async () => {
    const t = setup();
    await t.ctl.init();
    await t.ctl.undo();
    expect(t.calls("tracker.undoStatus")).toEqual([]);
  });

  it("a failed undo shows the reason", async () => {
    const t = setup({
      handlers: {
        "tracker.setStatus": () => done(transition("Rejected", "Applied")),
        "tracker.undoStatus": () => failed("Conflict", "x"),
      },
    });
    await t.ctl.init();
    await t.ctl.move(GLOBEX, "Rejected");
    await t.ctl.undo();
    expect(t.ctl.toasts[0]?.text).toBe(
      "Globex changed in the sheet. Showing its current status.",
    );
  });
});

describe("edit", () => {
  it("conflict reports the sheet value; useMine retries against it", async () => {
    const t = setup({
      handlers: {
        "tracker.updateCells": vi
          .fn()
          .mockReturnValueOnce(failed("Conflict", "c", { Notes: "theirs" }))
          .mockReturnValueOnce(done({})),
      },
    });
    await t.ctl.init();
    expect(await t.ctl.edit(GLOBEX, "Notes", "mine")).toEqual({
      conflict: "theirs",
    });
    expect(t.calls("tracker.updateCells")[0]).toEqual({
      ref: { key: GLOBEX, rowNumber: 3 },
      changes: { Notes: "mine" },
      expected: { Notes: "n" },
    });
    expect(await t.ctl.useMine(GLOBEX, "Notes", "mine")).toMatchObject({
      ok: true,
    });
    expect(t.calls("tracker.updateCells")[1]).toEqual({
      ref: { key: GLOBEX, rowNumber: 3 },
      changes: { Notes: "mine" },
      expected: { Notes: "theirs" },
    });
  });

  it("a __proto__ header conflict with no own value still gives text", async () => {
    const t = setup({
      handlers: { "tracker.updateCells": () => failed("Conflict", "c", {}) },
    });
    await t.ctl.init();
    expect(await t.ctl.edit(GLOBEX, "__proto__", "mine")).toEqual({
      conflict: "",
    });
  });

  it("other failures return the reason", async () => {
    const t = setup({
      handlers: {
        "tracker.updateCells": () => failed("FormulaCell", "formula"),
      },
    });
    await t.ctl.init();
    const r = await t.ctl.edit(GLOBEX, "Notes", "x");
    expect(r).toHaveProperty("error");
  });

  it("a failed save toasts when the panel no longer shows the row, and only then", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const t = setup({
      handlers: {
        "tracker.updateCells": async () => {
          await gate;
          return failed("Conflict", "x", { Notes: "theirs" });
        },
      },
    });
    await t.ctl.init();
    t.ctl.selected = GLOBEX;
    const shown = t.ctl.edit(GLOBEX, "Notes", "mine");
    t.ctl.selected = rowKey("Acme", ""); // another card was clicked
    release();
    expect(await shown).toEqual({ conflict: "theirs" });
    expect(t.ctl.toasts.map((x) => x.text)).toEqual([
      "A change to Globex couldn't be saved: x",
    ]);
  });

  it("a failed save stays silent while the panel still shows the row", async () => {
    const t = setup({
      handlers: {
        "tracker.updateCells": () => failed("FormulaCell", "formula"),
      },
    });
    await t.ctl.init();
    t.ctl.selected = GLOBEX;
    await t.ctl.edit(GLOBEX, "Notes", "x");
    expect(t.ctl.toasts).toEqual([]);
    expect(t.ctl.selected).toBe(GLOBEX);
  });

  it("queued counts as ok and shows at once", async () => {
    const t = setup({
      handlers: { "tracker.updateCells": () => queued("e1") },
    });
    await t.ctl.init();
    t.state.server = snap(rows(), {
      pending: [
        {
          id: "e1",
          type: "updateCells",
          key: GLOBEX,
          changes: { Salary: "100" },
          attempts: 0,
        },
      ],
      pendingWrites: 1,
    });
    expect(await t.ctl.edit(GLOBEX, "Salary", "100")).toMatchObject({
      ok: true,
    });
    expect(
      t.ctl.board.columns.flatMap((c) => c.cards).find((c) => c.key === GLOBEX)
        ?.pending,
    ).toBe("saving");
  });

  it("a Company edit moves the selection to the new key", async () => {
    const t = setup({ handlers: { "tracker.updateCells": () => done({}) } });
    await t.ctl.init();
    t.ctl.selected = GLOBEX;
    expect(await t.ctl.edit(GLOBEX, "Company", "Globex Inc")).toEqual({
      ok: true,
      key: rowKey("Globex Inc", ""),
    });
    expect(t.ctl.selected).toBe(rowKey("Globex Inc", ""));
  });
});

describe("failed writes", () => {
  const f = (id: string, code: string, message: string): FailedWrite => ({
    id,
    type: "setStatus",
    key: GLOBEX,
    company: "Globex",
    error: { code, message } as FailedWrite["error"],
    at: 1,
  });

  it("shows each once and acknowledges it", async () => {
    const t = setup();
    await t.ctl.init();
    const s = snap(rows(), { failed: [f("f1", "Forbidden", "nope")] });
    t.push(s);
    expect(t.ctl.toasts).toHaveLength(1);
    expect(t.ctl.toasts[0]?.text).toMatch(
      /^A change to Globex couldn't be saved: Google refused access/,
    );
    expect(t.calls("tracker.ackFailed")).toEqual([{ ids: ["f1"] }]);
    t.push(s); // the ack has not landed yet: not shown again
    expect(t.ctl.toasts).toHaveLength(1);
    expect(t.calls("tracker.ackFailed")).toHaveLength(1);
  });

  it("a queued write that met a conflict reads as a conflict", async () => {
    const t = setup();
    await t.ctl.init();
    t.push(snap(rows(), { failed: [f("f2", "Conflict", "c")] }));
    expect(t.ctl.toasts[0]?.text).toBe(
      "Globex changed in the sheet. Showing its current status.",
    );
  });
});

describe("failed queued edits", () => {
  it("a queued edit that met a conflict uses the generic failed-change copy", async () => {
    const t = setup();
    await t.ctl.init();
    t.push(
      snap(rows(), {
        failed: [
          {
            id: "f9",
            type: "updateCells",
            key: GLOBEX,
            company: "Globex",
            error: { code: "Conflict", message: "Changed in the sheet." },
            at: 1,
          } as FailedWrite,
        ],
      }),
    );
    expect(t.ctl.toasts[0]?.text).toBe(
      "A change to Globex couldn't be saved: Changed in the sheet.",
    );
  });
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

  it("several failed writes from one push are shown in turn, 8 s each", async () => {
    const t = setup();
    await t.ctl.init();
    t.push(snap(rows(), { failed: [f("f2", "Globex"), f("f1", "Acme")] }));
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

  it("a new move replaces the visible move message and restarts its timer", async () => {
    const t = setup({
      handlers: {
        "tracker.setStatus": () => done(transition("Rejected", "Applied")),
      },
    });
    await t.ctl.init();
    await t.ctl.move(GLOBEX, "Rejected");
    vi.advanceTimersByTime(5000);
    await t.ctl.move(rowKey("Acme", ""), "Rejected");
    expect(t.ctl.toasts).toHaveLength(1);
    expect(t.ctl.toast?.text).toBe("Moved Acme to Rejected");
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
    t.push(snap(rows(), { failed: [f("f1", "Acme")] }));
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

  it("malformed sh:board gives the defaults", async () => {
    await fakeBrowser.storage.local.set({ [STORAGE_KEYS.board]: 42 });
    const t = setup();
    await t.ctl.init();
    expect(t.ctl.view).toEqual({
      query: "",
      date: { kind: "any" },
      statuses: [],
      lastExpanded: false,
    });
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
      snap([row("Acme", ["Saved"], 2), row("Zed", ["Offer"], 3)], {
        loadedAt: NOON + 1,
      }),
    );
    expect(t.col("Offer")).toEqual(["Zed"]);
  });

  it("notice follows the snapshot", async () => {
    const t = setup({
      server: snap(rows(), { pendingWrites: 2, waitingWrites: 2 }),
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
    const s = snap(rows(), {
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
    const old = [row("Acme", ["Applied"], 2, { updatedOn: "2026-12-05" })];
    const t = setup({ server: snap(old) });
    await t.ctl.init();
    t.ctl.setView({ date: { kind: "stale" } });
    expect(t.ctl.board.visible).toBe(0);
    t.state.now = () => NOON + DAY; // the board was left open past midnight
    await t.ctl.refresh();
    expect(t.ctl.board.visible).toBe(1);

    // Visibility alone (hidden < 30 s: no load) also recomputes today.
    const u = setup({ server: snap(old) });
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
      server: snap([
        row("Acme", ["Saved"], 2, { updatedOn: "2026-12-18" }),
        row("Globex", ["Applied"], 3),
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
