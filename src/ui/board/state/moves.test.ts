import { afterEach, describe, expect, it, vi } from "vitest";
import {
  controllerRow,
  controllerSnap,
  done,
  failed,
  GLOBEX,
  queued,
  transition,
} from "@@/test/helpers/board";
import { must } from "@@/test/helpers/must";
import type {
  PendingWrite,
  TrackerSnapshot,
} from "@/service/contract/snapshot";
import type { LabelDef } from "@/tracker/types";
import { storageOf } from "@/ui/storage";
import type { Tracked } from "./edits";
import { createMoves } from "./moves";
import { createToasts } from "./toast-queue.svelte";

const PHONE: LabelDef = { label: "Phone screen", category: "In progress" };
const made: Array<{ destroy(): void }> = [];

afterEach(() => made.splice(0).forEach((t) => t.destroy()));

function setup(
  handlers: Record<string, () => unknown> = {},
  opts: { status?: string; shown?: LabelDef[]; categories?: false } = {},
) {
  const base = controllerSnap([
    controllerRow("Globex", [opts.status ?? "Applied"], 3),
  ]);
  const schema = {
    ...must(base.schema),
    ...(opts.categories === false ? { categories: [] } : {}),
  };
  const snapshot: TrackerSnapshot = { ...base, schema };
  const shown = {
    ...schema,
    labels: [...schema.labels, ...(opts.shown ?? [])],
  };
  const rpc = vi.fn<(method: string, params: unknown) => Promise<unknown>>(
    async (method) => handlers[method]?.(),
  );
  const tracked: Tracked[] = [];
  const toasts = createToasts();
  made.push(toasts);
  const reload = vi.fn(async () => {});
  const reloadAfter = vi.fn(async () => {});
  let seq = 0;
  const moves = createMoves({
    rpc: rpc as never,
    rowOf: (key) => snapshot.rows.find((r) => r.ref.key === key),
    nextId: () => `inflight:${++seq}`,
    track(write: PendingWrite) {
      const e = { write, settled: false };
      tracked.push(e);
      return e;
    },
    untrack: (e) => void tracked.splice(tracked.indexOf(e) >>> 0, 1),
    cancel: () => {},
    reload,
    reloadAfter,
    toasts,
    keyNow: (key) => key,
    words: () => storageOf("google-sheets").words,
    snapshot: () => snapshot,
    schema: () => shown,
  });
  const sent = (m: string) =>
    rpc.mock.calls.filter((c) => c[0] === m).map((c) => c[1]);
  const texts = () => toasts.list.map((t) => t.text);
  return {
    ...moves,
    rpc,
    sent,
    texts,
    tracked,
    toasts,
    reload,
    reloadAfter,
    shown,
  };
}

const added = (label = "Phone screen", def = PHONE) =>
  done({ ...transition(label, "Applied"), added: def });

describe("what goes with a move", () => {
  it("a picked category goes to the tracker and into the in-flight entry", async () => {
    const t = setup({ "tracker.setStatus": () => added() });
    await t.move(GLOBEX, "Phone screen", "In progress");
    expect(t.sent("tracker.setStatus")[0]).toMatchObject({
      label: "Phone screen",
      expected: ["Applied"],
      newUnder: "In progress",
    });
    expect(t.tracked[0]?.write).toMatchObject({ newUnder: "In progress" });
  });

  it("a status of the tracker's own list: no newUnder at all", async () => {
    const t = setup({ "tracker.setStatus": () => done() });
    await t.move(GLOBEX, "Rejected");
    expect(t.sent("tracker.setStatus")[0]).not.toHaveProperty("newUnder");
    expect(t.tracked[0]?.write).not.toHaveProperty("newUnder");
  });

  it("a status that waits because of another job carries its category", async () => {
    const t = setup({ "tracker.setStatus": () => done() }, { shown: [PHONE] });
    await t.move(GLOBEX, "Phone screen");
    expect(t.sent("tracker.setStatus")[0]).toMatchObject({
      newUnder: "In progress",
    });
  });

  it("an empty category is sent", async () => {
    const t = setup(
      { "tracker.setStatus": () => queued() },
      { categories: false },
    );
    await t.move(GLOBEX, "Phone screen", "");
    expect(t.sent("tracker.setStatus")[0]).toMatchObject({ newUnder: "" });
    expect(t.texts()).toEqual(["Moved Globex to Phone screen, a new status"]);
  });

  it("the given chain is what the move expects", async () => {
    const t = setup({ "tracker.setStatus": () => done() });
    await t.move(GLOBEX, "Rejected", undefined, ["Saved"]);
    expect(t.sent("tracker.setStatus")[0]).toMatchObject({
      expected: ["Saved"],
    });
  });
});

describe("the message of a move", () => {
  it("done with an added status: the tracker's spelling and category", async () => {
    const t = setup({
      "tracker.setStatus": () =>
        added("Phone Screen", { label: "Phone Screen", category: "closed" }),
    });
    await t.move(GLOBEX, "phone screen", "In progress");
    expect(t.texts()).toEqual([
      "Moved Globex to Phone Screen, a new status under Closed",
    ]);
  });

  it("done without an added status does not call it new", async () => {
    const t = setup({
      "tracker.setStatus": () => done(transition("Phone screen", "Applied")),
    });
    await t.move(GLOBEX, "Phone screen", "In progress");
    expect(t.texts()).toEqual(["Moved Globex to Phone screen"]);
  });

  it("queued with a picked category: new", async () => {
    const t = setup({ "tracker.setStatus": () => queued() });
    await t.move(GLOBEX, "Phone screen", "Applied");
    expect(t.texts()).toEqual([
      "Moved Globex to Phone screen, a new status under Applied",
    ]);
  });

  it("queued to a status that only waits, or one the list has: not new", async () => {
    const t = setup(
      { "tracker.setStatus": () => queued() },
      { shown: [PHONE] },
    );
    await t.move(GLOBEX, "Phone screen");
    await t.move(GLOBEX, "Rejected", "In progress");
    // The second Undo message takes the place of the first.
    expect(t.texts()).toEqual(["Moved Globex to Rejected"]);
  });
});

describe("undo of a move with a new status", () => {
  const undone = { "tracker.undoStatus": () => done() };

  it("sends the added status, and the in-flight entry removes it", async () => {
    const t = setup({ ...undone, "tracker.setStatus": () => added() });
    await t.move(GLOBEX, "Phone screen", "In progress");
    await t.undo();
    expect(t.sent("tracker.undoStatus")[0]).toMatchObject({ added: PHONE });
    expect(t.tracked.at(-1)?.write).toMatchObject({
      type: "undoStatus",
      removes: "Phone screen",
    });
  });

  it("without an added status: neither key", async () => {
    const t = setup({ ...undone, "tracker.setStatus": () => done() });
    await t.move(GLOBEX, "Rejected");
    await t.undo();
    expect(t.sent("tracker.undoStatus")[0]).not.toHaveProperty("added");
    expect(t.tracked.at(-1)?.write).not.toHaveProperty("removes");
  });

  it("a waiting move is cancelled alone, and its in-flight entry goes before the reload", async () => {
    const t = setup({
      "tracker.setStatus": () => queued("q7"),
      "tracker.cancelPending": () => "cancelled",
    });
    await t.move(GLOBEX, "Phone screen", "In progress");
    t.reload.mockImplementation(async () => {
      expect(t.tracked).toEqual([]);
    });
    await t.undo();
    expect(t.sent("tracker.cancelPending")).toEqual([{ id: "q7" }]);
    expect(t.sent("tracker.undoStatus")).toEqual([]);
    expect(t.tracked).toEqual([]);
  });
});

describe("adding the status a job already has", () => {
  const job = { status: "Phone screen" };

  it("adds it to the list only, with a message without Undo", async () => {
    const t = setup({ "tracker.addLabels": () => done() }, job);
    await t.move(GLOBEX, "Phone screen", "Applied");
    expect(t.sent("tracker.addLabels")).toEqual([
      { defs: [{ label: "Phone screen", category: "Applied" }] },
    ]);
    expect(t.sent("tracker.setStatus")).toEqual([]);
    expect(t.tracked).toEqual([]);
    expect(t.toasts.list).toMatchObject([
      {
        text: "Added Phone screen to your statuses, under Applied",
        undo: false,
      },
    ]);
    expect(t.reload).toHaveBeenCalledOnce();
  });

  it("names the category of the list, which somebody else may have filled meanwhile", async () => {
    const t = setup({ "tracker.addLabels": () => done() }, job);
    t.reload.mockImplementation(async () => void t.shown.labels.push(PHONE));
    await t.move(GLOBEX, "Phone screen", "Applied");
    expect(t.texts()).toEqual([
      "Added Phone screen to your statuses, under In progress",
    ]);
  });

  it("without categories the message names none", async () => {
    const t = setup(
      { "tracker.addLabels": () => done() },
      { ...job, categories: false },
    );
    await t.move(GLOBEX, "Phone screen", "");
    expect(t.texts()).toEqual(["Added Phone screen to your statuses"]);
  });

  it("queued: does not say that it was added", async () => {
    const t = setup({ "tracker.addLabels": () => queued() }, job);
    await t.move(GLOBEX, "Phone screen", "Applied");
    expect(t.texts()).toEqual([
      "Not saved yet. Can't reach Google right now. Check your connection and try again. The change will be saved when the tracker is reachable again.",
    ]);
  });

  it("failed: the reason, and the tracker is read again", async () => {
    const t = setup(
      { "tracker.addLabels": () => failed("Forbidden", "nope") },
      job,
    );
    await t.move(GLOBEX, "Phone screen", "Applied");
    expect(t.texts()).toEqual([
      expect.stringMatching(/^Google refused access/),
    ]);
    expect(t.reloadAfter).toHaveBeenCalledOnce();
  });

  it.each([
    ["no category was picked", "Phone screen", undefined, []],
    ["the list has it by now", "Phone screen", "Applied", [PHONE]],
  ])("does nothing when %s", async (_, label, category, shown) => {
    const t = setup({}, { ...job, shown });
    await t.move(GLOBEX, label, category);
    expect(t.rpc).not.toHaveBeenCalled();
    expect(t.texts()).toEqual([]);
  });
});
