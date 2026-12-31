// @vitest-environment happy-dom
/** any-status HLD §3.4 and §3.6 on the board's controller. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  controllerRow,
  controllerRows,
  controllerSnap,
  createControllerSetup,
  done,
  failed,
  GLOBEX,
  pend,
  queued,
  transition,
} from "@@/test/helpers/board";
import { must } from "@@/test/helpers/must";
import type { PendingWrite } from "@/service/contract/snapshot";
import { rowKey } from "@/tracker/keys";

const { setup, destroyAll } = createControllerSetup();
const ACME = rowKey("Acme", "");
const UNDER = "Closed"; // not "In progress", where an unknown status would stand anyway
const PHONE = { label: "Phone screen", category: UNDER };

beforeEach(() => {
  vi.useFakeTimers();
  fakeBrowser.reset();
});
afterEach(() => {
  destroyAll();
  vi.useRealTimers();
});

type Ctl = ReturnType<typeof setup>["ctl"];
const has = (ctl: Ctl) =>
  ctl.schema?.labels.some((l) => l.label === PHONE.label);

const waiting = (over: Partial<PendingWrite> = {}) =>
  pend({ id: "q1", label: PHONE.label, newUnder: UNDER, ...over });

/** A call that answers when the test says. */
function held() {
  let answer: (v: unknown) => void = () => {};
  const promise = new Promise((resolve) => (answer = resolve));
  return { handler: () => promise, answer: (v: unknown) => answer(v) };
}

describe("the statuses the board shows", () => {
  it("is the tracker's schema itself when nothing changes it, and null before a load", async () => {
    const t = setup();
    expect(t.ctl.schema).toBeNull();
    expect(t.ctl.unlisted).toEqual([]);
    await t.ctl.init();
    expect(t.ctl.schema).toBe(t.ctl.snapshot?.schema);
  });

  it("lists what the sheet uses but the list lacks", async () => {
    const t = setup({
      server: controllerSnap(controllerRows(), {
        unknownLabels: ["Referred"],
      }),
    });
    await t.ctl.init();
    expect(t.ctl.unlisted).toEqual([{ label: "Referred", category: "" }]);
  });

  it("in flight: the status is listed and the card stands in its category", async () => {
    const h = held();
    const t = setup({ handlers: { "tracker.setStatus": h.handler } });
    await t.ctl.init();
    const moving = t.ctl.move(GLOBEX, PHONE.label, UNDER);
    expect(has(t.ctl)).toBe(true);
    expect(t.col(UNDER)).toEqual(["Globex"]);
    expect(t.col("In progress")).toEqual([]);
    t.ctl.selected = GLOBEX;
    expect(t.ctl.selectedInfo?.column).toBe(UNDER);
    h.answer(failed("Conflict", "changed"));
    await moving;
  });

  it("refused: the card goes back and the status leaves", async () => {
    const t = setup({
      handlers: { "tracker.setStatus": () => failed("Conflict", "changed") },
    });
    await t.ctl.init();
    await t.ctl.move(GLOBEX, PHONE.label, UNDER);
    expect(has(t.ctl)).toBe(false);
    expect(t.col("Applied")).toEqual(["Globex"]);
  });

  it("refused: the status stays while another waiting change has it", async () => {
    const t = setup({
      server: controllerSnap(controllerRows(), {
        pending: [waiting({ key: ACME })],
        pendingWrites: 1,
      }),
      handlers: { "tracker.setStatus": () => failed("Conflict", "changed") },
    });
    await t.ctl.init();
    await t.ctl.move(GLOBEX, PHONE.label);
    expect(has(t.ctl)).toBe(true);
    expect(t.col(UNDER)).toEqual(["Acme"]);
  });

  it("a waiting move keeps it in a new board over the same snapshot", async () => {
    const server = controllerSnap(controllerRows(), {
      pending: [waiting()],
      pendingWrites: 1,
    });
    for (const t of [setup({ server }), setup({ server })]) {
      await t.ctl.init();
      expect(has(t.ctl)).toBe(true);
      expect(t.col(UNDER)).toEqual(["Globex"]);
    }
  });

  it("Undo of a waiting move removes it at once, and sends nothing about the status", async () => {
    const h = held();
    const t = setup({
      handlers: {
        "tracker.setStatus": () => queued("q1"),
        "tracker.cancelPending": () => "cancelled",
      },
    });
    await t.ctl.init();
    t.state.server = controllerSnap(controllerRows(), {
      pending: [waiting()],
      pendingWrites: 1,
    });
    await t.ctl.move(GLOBEX, PHONE.label, UNDER);
    t.handlers["tracker.load"] = h.handler; // the re-read after Undo never answers
    void t.ctl.undo();
    await vi.advanceTimersByTimeAsync(0);
    expect(has(t.ctl)).toBe(false);
    expect(t.col("Applied")).toEqual(["Globex"]);
    expect(t.calls("tracker.cancelPending")).toEqual([{ id: "q1" }]);
    expect(t.calls("tracker.undoStatus")).toEqual([]);
    expect(t.calls("tracker.addLabels")).toEqual([]);
  });

  it("Undo of a waiting move removes it at once, also before the move's re-read answered", async () => {
    const h = held();
    const t = setup({
      handlers: {
        "tracker.setStatus": () => queued("q1"),
        "tracker.cancelPending": () => "cancelled",
      },
    });
    await t.ctl.init();
    t.handlers["tracker.load"] = h.handler;
    void t.ctl.move(GLOBEX, PHONE.label, UNDER);
    await vi.advanceTimersByTimeAsync(0);
    void t.ctl.undo();
    await vi.advanceTimersByTimeAsync(0);
    expect(has(t.ctl)).toBe(false);
    expect(t.col("Applied")).toEqual(["Globex"]);
  });

  it("Undo of a saved move takes the status out while it is in flight", async () => {
    const h = held();
    const t = setup({
      handlers: {
        "tracker.setStatus": () =>
          done({ ...transition(PHONE.label, "Applied"), added: PHONE }),
        "tracker.undoStatus": h.handler,
      },
    });
    await t.ctl.init();
    const listed = controllerSnap(
      [
        controllerRow("Acme", ["Saved"], 2),
        controllerRow("Globex", [PHONE.label], 3),
      ],
      {},
    );
    const schema = must(listed.schema);
    listed.schema = { ...schema, labels: [...schema.labels, PHONE] };
    t.state.server = listed;
    await t.ctl.move(GLOBEX, PHONE.label, UNDER);
    expect(has(t.ctl)).toBe(true);
    const undoing = t.ctl.undo();
    expect(has(t.ctl)).toBe(false);
    expect(t.col("Applied")).toEqual(["Globex"]);
    h.answer(done());
    await undoing;
  });

  it("a move to a status that an Undo in flight may take out carries its category", async () => {
    const before = held();
    const t = setup({
      handlers: {
        "tracker.setStatus": (p: { label: string }) =>
          p.label === PHONE.label
            ? done({ ...transition(PHONE.label, "Applied"), added: PHONE })
            : before.handler(),
        "tracker.undoStatus": () => new Promise(() => {}),
      } as never,
    });
    await t.ctl.init();
    const listed = controllerSnap(
      [
        controllerRow("Acme", ["Saved"], 2),
        controllerRow("Globex", [PHONE.label], 3),
        controllerRow("Third", ["Saved"], 4),
      ],
      {},
    );
    const schema = must(listed.schema);
    listed.schema = { ...schema, labels: [...schema.labels, PHONE] };
    t.state.server = listed;
    await t.ctl.move(GLOBEX, PHONE.label, UNDER);
    // Not answered yet, and it may still be refused: only then is Phone screen the last status.
    void t.ctl.move(rowKey("Third", ""), "Trial day", "Applied");
    void t.ctl.undo();
    await vi.advanceTimersByTimeAsync(0);
    expect(has(t.ctl)).toBe(true);
    void t.ctl.move(ACME, PHONE.label);
    expect(t.calls("tracker.setStatus").at(-1)).toMatchObject({
      label: PHONE.label,
      newUnder: UNDER,
    });
  });
});

describe("naming a dropped card", () => {
  const start = async (
    handlers = {},
    server = controllerSnap(controllerRows()),
  ) => {
    const t = setup({ server, handlers });
    await t.ctl.init();
    t.ctl.startNaming(GLOBEX, UNDER);
    return t;
  };

  it("shows the card at the top of the column, filtered or not", async () => {
    const t = await start();
    t.ctl.setView({ query: "nothing matches this" });
    const cards = t.ctl.board.columns.find((c) => c.id === UNDER)?.cards;
    expect(cards).toMatchObject([{ company: "Globex", naming: true }]);
    expect(t.col("Applied")).toEqual([]);
    expect(t.ctl.naming).toEqual({ key: GLOBEX, column: UNDER, text: "" });
  });

  it("cancelled: the card goes back and nothing was sent", async () => {
    const t = await start();
    t.ctl.nameText(PHONE.label);
    t.ctl.cancelNaming();
    expect(t.ctl.naming).toBeNull();
    expect(t.col("Applied")).toEqual(["Globex"]);
    expect(t.calls("tracker.setStatus")).toEqual([]);
  });

  it("confirmed twice: one move to the new status under the column", async () => {
    const t = await start({ "tracker.setStatus": () => queued("q1") });
    t.ctl.nameText(PHONE.label);
    expect(t.ctl.confirmNaming(true)).toBe(true);
    expect(t.col(UNDER)).toEqual(["Globex"]);
    expect(t.ctl.confirmNaming(false)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.calls("tracker.setStatus")).toEqual([
      {
        ref: { key: GLOBEX, rowNumber: 3 },
        label: PHONE.label,
        expected: ["Applied"],
        newUnder: UNDER,
      },
    ]);
  });

  it("an unlisted status the job already has is added, the job stays", async () => {
    const server = controllerSnap([controllerRow("Globex", [PHONE.label], 3)], {
      unknownLabels: [PHONE.label],
    });
    const t = await start({ "tracker.addLabels": () => done() }, server);
    t.ctl.nameText(PHONE.label);
    t.ctl.confirmNaming(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.calls("tracker.addLabels")).toEqual([{ defs: [PHONE] }]);
    expect(t.calls("tracker.setStatus")).toEqual([]);
  });

  it("the job changed while it was named: a conflict, and no move", async () => {
    // As the backend: the change is made only if the job is as expected.
    const t = await start({
      "tracker.setStatus": (p: { expected: string[] }) =>
        p.expected.join() === "Offer" ? done() : failed("Conflict", "changed"),
    });
    t.state.server = controllerSnap([
      controllerRow("Acme", ["Saved"], 2),
      controllerRow("Globex", ["Offer"], 3),
    ]);
    t.push(t.state.server);
    expect(t.ctl.naming?.key).toBe(GLOBEX);
    t.ctl.nameText(PHONE.label);
    t.ctl.confirmNaming(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.calls("tracker.setStatus")[0]).toMatchObject({
      expected: ["Applied"],
    });
    expect(t.ctl.toasts.map((x) => x.text)).toEqual([
      "Globex changed in the sheet. Showing its current status.",
    ]);
    expect(t.col("Offer")).toEqual(["Globex"]);
    expect(has(t.ctl)).toBe(false);
  });

  it("a job removed meanwhile ends the naming", async () => {
    const t = await start();
    t.push(controllerSnap([controllerRow("Acme", ["Saved"], 2)]));
    expect(t.ctl.naming).toBeNull();
    // It does not come back with the job.
    t.push(controllerSnap(controllerRows()));
    expect(t.ctl.naming).toBeNull();
  });
});
