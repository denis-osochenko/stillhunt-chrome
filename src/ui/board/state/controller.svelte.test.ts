// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  controllerRow,
  controllerRows,
  controllerSnap,
  createControllerSetup,
  done,
  failed,
  flush,
  GLOBEX,
  pend,
  queued,
  transition,
} from "@@/test/helpers/board";
import type {
  PendingWrite,
  TrackerSnapshot,
} from "@/service/contract/snapshot";
import { rowKey } from "@/tracker/keys";
import { VALIDATORS } from "@/service/validate";

const { setup, destroyAll } = createControllerSetup();

beforeEach(() => {
  vi.useFakeTimers();
  fakeBrowser.reset();
});
afterEach(() => {
  destroyAll();
  vi.useRealTimers();
});

describe("move", () => {
  it("a card waiting to be inserted moves with a ref the worker accepts", async () => {
    const t = setup({
      handlers: { "tracker.setStatus": () => queued("q2") },
    });
    t.state.server = controllerSnap(controllerRows(), {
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
    t.state.server = controllerSnap([
      controllerRow("Acme", ["Saved"], 2),
      controllerRow("Globex", ["Rejected"], 2, { updatedOn: "2026-12-18" }),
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
    t.state.server = controllerSnap(controllerRows(), {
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
    release(
      controllerSnap(controllerRows(), {
        pending: [pend({ id: "q9" })],
        pendingWrites: 1,
      }),
    );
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
    t.state.server = controllerSnap([
      controllerRow("Globex", ["Rejected"], 2, { updatedOn: "2026-12-18" }),
      controllerRow("Acme", ["Saved"], 3),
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

  it("of a move goes to the card's new name when the company was changed since", async () => {
    const t = setup({
      handlers: {
        "tracker.setStatus": () => done(transition("Rejected", "Applied")),
        "tracker.updateCells": () => done({}),
        "tracker.undoStatus": () => done({}),
      },
    });
    await t.ctl.init();
    t.state.server = controllerSnap([controllerRow("Globex", ["Rejected"], 2)]);
    await t.ctl.move(GLOBEX, "Rejected");
    t.state.server = controllerSnap([
      controllerRow("Initech", ["Rejected"], 2),
    ]);
    await t.ctl.edit(GLOBEX, "Company", "Initech");
    await t.ctl.undo();
    expect(t.calls("tracker.undoStatus")).toMatchObject([
      { ref: { key: rowKey("Initech", "") } },
    ]);
  });

  it("of a move still finds the card when renaming it back was refused", async () => {
    const t = setup({
      handlers: {
        "tracker.setStatus": () => done(transition("Rejected", "Applied")),
        "tracker.updateCells": vi
          .fn()
          .mockReturnValueOnce(done({}))
          .mockReturnValueOnce(failed("Duplicate", "x")),
        "tracker.undoStatus": () => done({}),
      },
    });
    await t.ctl.init();
    t.state.server = controllerSnap([controllerRow("Globex", ["Rejected"], 2)]);
    await t.ctl.move(GLOBEX, "Rejected");
    t.state.server = controllerSnap([
      controllerRow("Initech", ["Rejected"], 2),
    ]);
    await t.ctl.edit(GLOBEX, "Company", "Initech");
    await t.ctl.edit(rowKey("Initech", ""), "Company", "Globex");
    await t.ctl.undo();
    expect(t.calls("tracker.undoStatus")).toMatchObject([
      { ref: { key: rowKey("Initech", "") } },
    ]);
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
    t.state.server = controllerSnap(controllerRows(), {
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
