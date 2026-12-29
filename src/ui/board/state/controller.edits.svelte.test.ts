// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  controllerRows,
  controllerSnap,
  createControllerSetup,
  done,
  failed,
  GLOBEX,
  queued,
} from "@@/test/helpers/board";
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

  it("queued counts as ok and shows at once", async () => {
    const t = setup({
      handlers: { "tracker.updateCells": () => queued("e1") },
    });
    await t.ctl.init();
    t.state.server = controllerSnap(controllerRows(), {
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
    const s = controllerSnap(controllerRows(), {
      failed: [f("f1", "Forbidden", "nope")],
    });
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

  it("leaves a failed change to My details to Settings (my-details HLD D8)", async () => {
    const t = setup();
    await t.ctl.init();
    t.push(
      controllerSnap(controllerRows(), {
        failed: [
          { ...f("f3", "RowNotFound", "gone"), type: "detail", key: "GitHub" },
        ],
      }),
    );
    expect(t.ctl.toasts).toEqual([]);
    expect(t.calls("tracker.ackFailed")).toEqual([]);
  });

  it("a queued write that met a conflict reads as a conflict", async () => {
    const t = setup();
    await t.ctl.init();
    t.push(
      controllerSnap(controllerRows(), { failed: [f("f2", "Conflict", "c")] }),
    );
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
      controllerSnap(controllerRows(), {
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
