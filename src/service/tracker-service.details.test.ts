import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError } from "@/errors";
import type { MemoryBackend } from "@/backends/memory";
import type { WriteOp } from "@/backends/types";
import type { DetailChange } from "@/tracker/details";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { must } from "@@/test/helpers/must";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";
import { until } from "@@/test/helpers/until";
import { writeBackendConfig } from "./backend-config";
import { TrackerService } from "./tracker-service";

const op = (change: DetailChange): WriteOp => ({
  type: "changeDetail",
  change,
});
const setValue = (name: string, text: string): WriteOp =>
  op({ kind: "set", name, field: "value", text });
const snap = async () => must(await stored());
const value = async (name: string) =>
  (await snap()).details?.find((d) => d.name === name)?.value;
const failed = async () =>
  (await fakeBrowser.storage.local.get("sh:failed"))["sh:failed"];

/** A tracker whose details the service has read once. */
async function start() {
  const b = await seeded();
  const svc = serviceFor(b);
  await svc.load();
  return { b, svc };
}
/** Google carries the next detail change out, but its answer is lost. */
function loseAnswer(b: MemoryBackend): void {
  const run = b.changeDetail.bind(b);
  vi.spyOn(b, "changeDetail").mockImplementationOnce(async (...args) => {
    await run(...args);
    throw new TrackerError("Offline", "No connection.");
  });
}
const tab = (b: MemoryBackend) => b.doc.tables.details;
const H = ["Name", "Value"];
const ID = "123e4567-e89b-42d3-a456-426614174000";
/** The tab as another person leaves it. */
function edited(b: MemoryBackend, rows: string[][]): void {
  b.doc = { ...b.doc, tables: { ...b.doc.tables, details: rows } };
}
/** The next detail change cannot reach Google. */
const offlineOnce = (b: MemoryBackend) =>
  vi
    .spyOn(b, "changeDetail")
    .mockRejectedValueOnce(new TrackerError("Offline", "No connection."));

describe("My details in the service", () => {
  beforeEach(() => fakeBrowser.reset());

  it("a load publishes the details, and writes nothing to a tracker without the tab", async () => {
    const { b } = await start();
    expect((await snap()).details).toHaveLength(6);
    expect((await snap()).pendingDetails).toEqual([]);
    expect(b.doc.tables.details).toBeUndefined();
  });

  it("the written list is published before the reload", async () => {
    const { b, svc } = await start();
    let before: string | undefined;
    const load = b.load.bind(b);
    vi.spyOn(b, "load").mockImplementationOnce(async () => {
      before = await value("GitHub");
      expect((await snap()).pendingDetails).toEqual([]);
      return load();
    });
    const out = await svc.write(setValue("GitHub", "gh"));
    expect(out).toMatchObject({ status: "done", result: {} });
    expect(before).toBe("gh");
    expect(await value("GitHub")).toBe("gh");
    // It leaves no `written` mark: that is for the board's rows.
    expect((await snap()).pending).toEqual([]);
  });

  it("a failed reload keeps the new list", async () => {
    const { b, svc } = await start();
    vi.spyOn(b, "load").mockRejectedValueOnce(new TrackerError("Offline"));
    await svc.write(setValue("GitHub", "gh"));
    expect(await snap()).toMatchObject({
      stale: true,
      error: { code: "Offline" },
    });
    expect(await value("GitHub")).toBe("gh");
  });

  it("a queued change waits in pendingDetails, and is written on retry in order", async () => {
    const { b, svc } = await start();
    offlineOnce(b);
    const out = await svc.write(setValue("GitHub", "one"));
    expect(out).toMatchObject({ status: "queued", error: { code: "Offline" } });
    expect(await snap()).toMatchObject({
      pendingDetails: [
        {
          id: out.status === "queued" ? out.id : "",
          change: { kind: "set", name: "GitHub", field: "value", text: "one" },
        },
      ],
      pendingWrites: 1,
      waitingWrites: 1,
    });
    expect(await value("GitHub")).toBe("");
    offlineOnce(b);
    await svc.write(
      op({ kind: "set", name: "GitHub", field: "name", text: "GitLab" }),
    );
    expect((await snap()).pendingDetails).toHaveLength(2);
    await svc.retry();
    expect((await snap()).pendingDetails).toEqual([]);
    expect(await value("GitLab")).toBe("one");
  });

  it("a cancelled change is gone from pendingDetails and is never written", async () => {
    const { b, svc } = await start();
    offlineOnce(b);
    const out = await svc.write(setValue("GitHub", "gh"));
    if (out.status !== "queued") throw new Error("expected queued");
    expect(await svc.cancelPending({ id: out.id })).toBe("cancelled");
    expect((await snap()).pendingDetails).toEqual([]);
    await svc.retry();
    expect(b.doc.tables.details).toBeUndefined();
  });

  it.each([
    [setValue("Gone", "x"), "RowNotFound"],
    [op({ kind: "add", name: "email", value: "" }), "Duplicate"],
  ])("a refusal is answered and stores no failure %#", async (write, code) => {
    const { b, svc } = await start();
    expect(await svc.write(write)).toMatchObject({
      status: "failed",
      error: { code },
    });
    expect(b.doc.tables.details).toBeUndefined();
    expect((await snap()).failed).toEqual([]);
    expect((await snap()).pendingDetails).toEqual([]);
  });

  it("a failure nobody waits for is recorded by name, without the value", async () => {
    const { b, svc } = await start();
    offlineOnce(b);
    await svc.write(op({ kind: "add", name: "Blog", value: "private-value" }));
    // Another device adds the same name meanwhile.
    b.doc.tables.details = [
      ["Name", "Value"],
      ["blog", "theirs"],
    ];
    await svc.retry();
    expect((await snap()).failed).toMatchObject([
      {
        type: "detail",
        key: "blog",
        company: "Blog",
        error: { code: "Duplicate" },
      },
    ]);
    expect(JSON.stringify(await failed())).not.toContain("private-value");
    expect((await snap()).details).toEqual([{ name: "blog", value: "theirs" }]);
  });

  it("Forbidden turns the tracker read-only; after that nothing is queued", async () => {
    const b = await seeded();
    const config = { type: "google-sheets", id: "m1" } as const;
    await writeBackendConfig(config);
    const svc = new TrackerService({
      backends: fixedFactory(
        {
          backend: b,
          kind: "google-sheets",
          config,
          source: { name: "Mem", id: "m1" },
        },
        { canEdit: false },
      ),
      now: () => 1000,
    });
    await svc.load();
    const spy = vi
      .spyOn(b, "changeDetail")
      .mockRejectedValue(new TrackerError("Forbidden", "no"));
    for (let i = 0; i < 2; i++)
      expect(await svc.write(setValue("GitHub", "gh"))).toMatchObject({
        status: "failed",
        error: { code: "ReadOnly" },
      });
    expect((await snap()).readOnly).toBe(true);
    expect(spy).toHaveBeenCalledOnce();
    expect((await snap()).pendingWrites).toBe(0);
  });

  it("another tracker's list is not kept when its own load fails", async () => {
    const { b, svc } = await start();
    await svc.write(setValue("GitHub", "gh"));
    vi.spyOn(b, "load").mockRejectedValue(new TrackerError("Offline"));
    const other = new TrackerService({
      backends: fixedFactory({
        backend: b,
        kind: "google-sheets",
        config: { type: "google-sheets", id: "m2" },
        source: { name: "Other", id: "m2" },
      }),
      now: () => 2000,
    });
    await other.load();
    expect(await snap()).not.toHaveProperty("details");
  });
});

describe("a detail change whose answer was lost", () => {
  beforeEach(() => fakeBrowser.reset());

  it.each<[string, DetailChange, string[][]]>([
    [
      "a removal",
      { kind: "remove", name: "GitHub" },
      [H, ["Email", "e"], ["GitHub", "old"]],
    ],
    [
      "a rename",
      { kind: "set", name: "GitHub", field: "name", text: "Code" },
      [H, ["Code", "g"], ["Email", "e"], ["GitHub", "old"]],
    ],
    [
      "a new detail",
      { kind: "add", name: "Site", value: "s" },
      [H, ["GitHub", "g"], ["Email", "e"], ["GitHub", "old"], ["Site", "s"]],
    ],
  ])("%s is made once and not reported", async (_, change, expected) => {
    const { b, svc } = await start();
    edited(b, [H, ["GitHub", "g"], ["Email", "e"], ["GitHub", "old"]]);
    loseAnswer(b);
    expect(await svc.write(op(change))).toMatchObject({ status: "queued" });
    await svc.retry();
    expect(tab(b)).toEqual(expected);
    expect(await failed()).toBeUndefined();
    expect((await snap()).pendingWrites).toBe(0);
  });
});

describe("a Remove that had to wait before it could read the sheet", () => {
  beforeEach(() => fakeBrowser.reset());
  const START = [H, ["GitHub", "gh"], ["Email", "e"]];
  const THEIRS = [H, ["GitHub", "theirs"], ["Email", "e"]];
  const REASON = "“GitHub” has another value now, so it was not removed.";

  async function waiting(b: MemoryBackend, svc: TrackerService) {
    edited(b, START);
    await svc.load();
    offlineOnce(b);
    const change: DetailChange = { kind: "remove", name: "GitHub", seen: "gh" };
    expect(await svc.write(op(change), { id: ID })).toMatchObject({
      status: "queued",
    });
  }

  it("spares a row whose value was changed meanwhile, and says so", async () => {
    const { b, svc } = await start();
    await waiting(b, svc);
    edited(b, THEIRS);
    await svc.load(); // the page's list may show the new value by then
    await svc.retry();
    expect(tab(b)).toEqual(THEIRS);
    expect(await failed()).toMatchObject([
      { id: ID, error: { message: REASON } },
    ]);
  });

  it("does so also after a restart of the worker, or when the worker stopped before its first try", async () => {
    const { b, svc } = await start();
    edited(b, START);
    await svc.load();
    vi.spyOn(b, "changeDetail").mockReturnValueOnce(new Promise(() => {}));
    void svc.write(op({ kind: "remove", name: "GitHub", seen: "gh" }), {
      id: ID,
    });
    await until(() => expect(b.changeDetail).toHaveBeenCalled());
    edited(b, THEIRS);
    await serviceFor(b).retry();
    expect(tab(b)).toEqual(THEIRS);
    expect(await failed()).toMatchObject([
      { id: ID, error: { message: REASON } },
    ]);
  });

  it("is made when the value is the one the user saw", async () => {
    const { b, svc } = await start();
    await waiting(b, svc);
    await svc.retry();
    expect(tab(b)).toEqual([H, ["Email", "e"]]);
  });

  it("counts the user's own waiting value as the one they saw", async () => {
    const { b, svc } = await start();
    edited(b, START);
    await svc.load();
    vi.spyOn(b, "changeDetail").mockRejectedValue(
      new TrackerError("Offline", "No connection."),
    );
    await svc.write(setValue("GitHub", " mine "));
    await svc.write(op({ kind: "remove", name: "GitHub", seen: "mine" }), {
      id: ID,
    });
    vi.mocked(b.changeDetail).mockRestore();
    await svc.retry();
    expect(tab(b)).toEqual([H, ["Email", "e"]]);
  });

  it("without a wait takes the row that has the name now", async () => {
    const { b, svc } = await start();
    edited(b, START);
    await svc.load();
    edited(b, THEIRS);
    await svc.write(op({ kind: "remove", name: "GitHub", seen: "gh" }), {
      id: ID,
    });
    expect(tab(b)).toEqual([H, ["Email", "e"]]);
  });
});

describe("undoing a removal", () => {
  beforeEach(() => fakeBrowser.reset());
  const ROWS = [
    [...H, "Mine"],
    ["Phone", "1", "work"],
    ["GitHub", "g", "note"],
  ];
  const opened = async () => {
    const s = await start();
    edited(s.b, ROWS);
    await s.svc.load();
    return s;
  };
  const remove = op({ kind: "remove", name: "Phone" });

  it("that was written brings the whole row back; the answer has no row data", async () => {
    const { b, svc } = await opened();
    const out = await svc.write(remove, { id: ID });
    expect(out).toEqual({
      status: "done",
      result: { details: [{ name: "GitHub", value: "g" }] },
    });
    expect(await svc.undoRemoval({ id: ID })).toMatchObject({ status: "done" });
    expect(tab(b)).toEqual(ROWS);
  });

  it("keeps its place before the changes made after it", async () => {
    const { b, svc } = await opened();
    const outs = await Promise.all([
      svc.write(remove, { id: ID }),
      svc.undoRemoval({ id: ID }),
      svc.write(setValue("GitHub", "new")),
    ]);
    const list = (o: unknown) =>
      (o as { result: { details: { value: string }[] } }).result.details.map(
        (d) => d.value,
      );
    expect(outs.map(list)).toEqual([
      ["1", "g"],
      ["1", "g"],
      ["1", "new"],
    ]);
    expect(tab(b)?.[1]).toEqual(ROWS[1]);
  });

  it("waits like any change, and survives a restart of the worker", async () => {
    const { b, svc } = await opened();
    await svc.write(remove, { id: ID });
    offlineOnce(b);
    expect(await svc.undoRemoval({ id: ID })).toMatchObject({
      status: "queued",
    });
    expect((await snap()).pendingDetails).toMatchObject([
      { change: { kind: "restore", name: "Phone", value: "1" } },
    ]);
    await serviceFor(b).retry();
    expect(tab(b)).toEqual(ROWS);
  });

  it("a waiting removal says so when the value was changed meanwhile", async () => {
    const { b, svc } = await opened();
    loseAnswer(b);
    await svc.write(remove, { id: ID });
    await b.changeDetail({ kind: "add", name: "Phone", value: "2" });
    await svc.retry();
    expect(await failed()).toMatchObject([
      { id: ID, company: "Phone", error: { code: "Conflict" } },
    ]);
    expect(tab(b)?.at(-1)).toContain("2");
  });

  it("that never went out drops it", async () => {
    const { b, svc } = await opened();
    offlineOnce(b);
    await svc.write(remove, { id: ID });
    const out = await svc.undoRemoval({ id: ID });
    expect(out).toMatchObject({
      status: "done",
      result: { details: [{ name: "Phone" }, { name: "GitHub" }] },
    });
    expect((await snap()).pendingWrites).toBe(0);
    expect(tab(b)).toEqual(ROWS);
  });

  it("that waited and was written since brings the whole row back", async () => {
    const { b, svc } = await opened();
    offlineOnce(b);
    await svc.write(remove, { id: ID });
    await svc.retry();
    expect(tab(b)).toHaveLength(2);
    await svc.undoRemoval({ id: ID });
    expect(tab(b)).toEqual(ROWS);
  });

  it("whose answer was lost brings the row back, also after a restart of the worker", async () => {
    const { b, svc } = await opened();
    loseAnswer(b);
    expect(await svc.write(remove, { id: ID })).toMatchObject({
      status: "queued",
    });
    expect(tab(b)).toHaveLength(2);
    expect(await serviceFor(b).undoRemoval({ id: ID })).toMatchObject({
      status: "done",
    });
    expect(tab(b)).toEqual(ROWS);
    expect((await snap()).pendingWrites).toBe(0);
  });

  it("is itself made once when its answer is lost", async () => {
    const { b, svc } = await opened();
    await svc.write(remove, { id: ID });
    loseAnswer(b);
    expect(await svc.undoRemoval({ id: ID })).toMatchObject({
      status: "queued",
    });
    await svc.retry();
    expect(tab(b)).toEqual(ROWS);
    expect(await failed()).toBeUndefined();
  });

  it("that failed can be tried again", async () => {
    const { b, svc } = await opened();
    await svc.write(remove, { id: ID });
    vi.spyOn(b, "changeDetail").mockRejectedValueOnce(
      new TrackerError("Unknown", "x"),
    );
    expect(await svc.undoRemoval({ id: ID })).toMatchObject({
      status: "failed",
    });
    await svc.undoRemoval({ id: ID });
    expect(tab(b)).toEqual(ROWS);
  });

  it("the worker does not know says so", async () => {
    const { svc } = await opened();
    expect(await svc.undoRemoval({ id: ID })).toMatchObject({
      status: "failed",
      error: { message: "The removal can't be undone any more." },
    });
  });

  it("asked for while the queue runs keeps the waiting removal from going out", async () => {
    const { b, svc } = await opened();
    offlineOnce(b);
    await svc.write(setValue("GitHub", "new"));
    offlineOnce(b);
    await svc.write(remove, { id: ID });
    const queued = async () =>
      (await fakeBrowser.storage.local.get("sh:queue"))[
        "sh:queue"
      ] as unknown[];
    const run = b.changeDetail.bind(b);
    let undone: Promise<unknown> | undefined;
    const spy = vi
      .spyOn(b, "changeDetail")
      .mockImplementationOnce(async (...args) => {
        undone = svc.undoRemoval({ id: ID });
        await until(async () => expect(await queued()).toHaveLength(3));
        return run(...args);
      });
    await svc.retry();
    await undone;
    expect(spy.mock.calls.map(([change]) => change.kind)).not.toContain(
      "remove",
    );
    expect(tab(b)?.[1]).toEqual(ROWS[1]);
    expect((await snap()).pendingWrites).toBe(0);
  });

  it("asked for while the removal is written keeps the row itself when it has to wait", async () => {
    const { b, svc } = await opened();
    const queue = async () =>
      (await fakeBrowser.storage.local.get("sh:queue"))["sh:queue"];
    const change = b.changeDetail.bind(b);
    let undo: Promise<unknown> | undefined;
    vi.spyOn(b, "changeDetail")
      .mockImplementationOnce(async (...args) => {
        undo = svc.undoRemoval({ id: ID });
        await until(async () => expect(await queue()).toHaveLength(2));
        return change(...args);
      })
      .mockRejectedValueOnce(new TrackerError("Offline", "x"));
    await svc.write(remove, { id: ID });
    await undo;
    expect(tab(b)).toHaveLength(2);
    await fakeBrowser.storage.local.remove("sh:removed"); // kept for a day only
    await svc.retry();
    expect(tab(b)).toEqual(ROWS);
  });

  it("asked for right behind the removal comes after it", async () => {
    const { b, svc } = await opened();
    const outs = await Promise.all([
      svc.write(remove, { id: ID }),
      svc.undoRemoval({ id: ID }),
    ]);
    expect(outs.map((o) => o.status)).toEqual(["done", "done"]);
    expect(tab(b)).toEqual(ROWS);
  });

  it("is written although the last try of the removal had failed", async () => {
    const { b, svc } = await opened();
    loseAnswer(b);
    await svc.write(remove, { id: ID });
    offlineOnce(b);
    await svc.retry();
    expect(await svc.undoRemoval({ id: ID })).toMatchObject({
      status: "done",
    });
    expect(tab(b)).toEqual(ROWS);
  });

  it("the row is deleted from the browser after a day, and with a discard", async () => {
    let now = 1000;
    const b = await seeded();
    const svc = serviceFor(b, () => now);
    await svc.load();
    const kept = async () =>
      (await fakeBrowser.storage.local.get("sh:removed"))["sh:removed"];
    await svc.write(op({ kind: "remove", name: "Email" }), { id: ID });
    now += 23 * 60 * 60 * 1000;
    await svc.retry();
    expect(await kept()).toHaveLength(1);
    now += 2 * 60 * 60 * 1000;
    await svc.retry();
    expect(await kept()).toBeUndefined();
    await svc.write(op({ kind: "remove", name: "Phone" }), { id: ID });
    await svc.discardPending();
    expect(await kept()).toBeUndefined();
  });

  it("is over with the tracker it was made in, and the row is not kept", async () => {
    const { svc } = await opened();
    await svc.write(remove, { id: ID });
    const kept = async () =>
      (await fakeBrowser.storage.local.get("sh:removed"))["sh:removed"];
    expect(await kept()).toHaveLength(1);
    await svc.disconnect();
    expect(await kept()).toBeUndefined();
  });
});

describe("how name changes ended (HLD §6.3)", () => {
  beforeEach(() => fakeBrowser.reset());
  const rename = op({
    kind: "set",
    name: "Phone",
    field: "name",
    text: "Mobile",
  });
  const ended = async () => (await snap()).endedNames;
  const taken = {
    id: ID,
    error: { code: "Duplicate", message: "“Mobile” is already in the list." },
  };

  it("a written one is on record in the copy that has its list", async () => {
    const { b, svc } = await start();
    edited(b, [H, ["Phone", "1"]]);
    let first: unknown;
    const load = b.load.bind(b);
    vi.spyOn(b, "load").mockImplementationOnce(async () => {
      const { details, endedNames, pendingDetails } = await snap();
      first = { details, endedNames, pendingDetails };
      return load();
    });
    await svc.write(rename, { id: ID });
    expect(first).toEqual({
      details: [{ name: "Mobile", value: "1" }],
      endedNames: [{ id: ID }],
      pendingDetails: [],
    });
    expect(await ended()).toEqual([{ id: ID }]);
  });

  it("a refused one has its reason, also when its caller was told, and also for the next worker", async () => {
    const { b, svc } = await start();
    edited(b, [H, ["Phone", "1"], ["Mobile", "9"]]);
    await svc.write(rename, { id: ID });
    expect(await ended()).toEqual([taken]);
    await serviceFor(b).load();
    expect(await ended()).toEqual([taken]);
  });

  it("one that waited, a new detail and an Undo are on record too; values and removals are not", async () => {
    const { b, svc } = await start();
    offlineOnce(b);
    await svc.write(op({ kind: "add", name: "Site", value: "" }), { id: ID });
    expect(await ended()).toEqual([]);
    await svc.write(setValue("Email", "e"));
    expect(await ended()).toEqual([{ id: ID }]);
    const removal = "223e4567-e89b-42d3-a456-426614174000";
    await svc.write(op({ kind: "remove", name: "Email" }), { id: removal });
    expect(await ended()).toHaveLength(1);
    await svc.undoRemoval({ id: removal });
    expect(await ended()).toHaveLength(2);
  });

  it("a cancelled one is not", async () => {
    const { b, svc } = await start();
    offlineOnce(b);
    await svc.write(rename, { id: ID });
    await svc.cancelPending({ id: ID });
    expect(await ended()).toEqual([]);
  });

  it("the last twenty are kept, of this tracker only", async () => {
    const { b, svc } = await start();
    for (let i = 0; i < 22; i++)
      await svc.write(op({ kind: "add", name: `New ${i}`, value: "" }), {
        id: `id${i}`,
      });
    expect((await ended())?.map((e) => e.id)).toEqual(
      Array.from({ length: 20 }, (_, i) => `id${21 - i}`),
    );
    const other = new TrackerService({
      backends: fixedFactory({
        backend: b,
        kind: "google-sheets",
        config: { type: "google-sheets", id: "m2" },
        source: { name: "Other", id: "m2" },
      }),
      now: () => 2000,
    });
    await other.load();
    expect(await ended()).toEqual([]);
  });

  it("every stored copy has a higher number than the one before", async () => {
    const { b, svc } = await start();
    const first = must((await snap()).rev);
    await svc.write(setValue("Email", "e"));
    const second = must((await snap()).rev);
    expect(second).toBeGreaterThan(first);
    await serviceFor(b).load();
    expect((await snap()).rev).toBeGreaterThan(second);
  });
});

describe("a name that another page is changing (HLD §6.3)", () => {
  beforeEach(() => fakeBrowser.reset());
  const rename = op({
    kind: "set",
    name: "Phone",
    field: "name",
    text: "Mobile",
  });
  const remove = (name: string) => op({ kind: "remove", name });
  const add = (name: string) => op({ kind: "add", name, value: "new" });

  it.each([
    ["a value for the old name", [rename], setValue(" phone ", "v")],
    ["a removal under the old name", [rename], remove("Phone")],
    ["a second rename", [rename], rename],
    [
      "a value for a detail that is being removed",
      [remove("Phone")],
      setValue("Phone", "v"),
    ],
    [
      "a value for the old name when another row takes it",
      [rename, add("Phone")],
      setValue("Phone", "v"),
    ],
  ])("%s is refused at once", async (_, waiting, change) => {
    const { b, svc } = await start();
    edited(b, [H, ["Phone", "1"], ["Email", "e"]]);
    vi.spyOn(b, "changeDetail").mockRejectedValue(
      new TrackerError("Offline", "No connection."),
    );
    for (const w of waiting) await svc.write(w);
    expect(await svc.write(change)).toEqual({
      status: "failed",
      error: {
        code: "Conflict",
        message: expect.stringContaining("is being changed"),
      },
    });
    expect((await snap()).pendingWrites).toBe(waiting.length);
  });

  it("changes to other details, and a new detail under the old name, go on", async () => {
    const { b, svc } = await start();
    edited(b, [H, ["Phone", "1"], ["Email", "e"]]);
    vi.spyOn(b, "changeDetail").mockRejectedValueOnce(
      new TrackerError("Offline", "No connection."),
    );
    await svc.write(setValue("Phone", "2"));
    await svc.write(rename);
    await svc.write(setValue("Email", "f"));
    await svc.write(add("Phone"));
    expect(tab(b)).toEqual([
      H,
      ["Mobile", "2"],
      ["Email", "f"],
      ["Phone", "new"],
    ]);
  });
});

it("an Undo pressed while the removal was on its way has the row however long both wait", async () => {
  await fakeBrowser.reset();
  const b = await seeded();
  let now = 1000;
  const svc = serviceFor(b, () => now);
  await svc.load();
  edited(b, [H, ["Phone", "1"], ["Email", "e"]]);
  const offline = () => new TrackerError("Offline", "No connection.");
  const run = b.changeDetail.bind(b);
  let undo: Promise<unknown> | undefined;
  const calls = vi
    .spyOn(b, "changeDetail")
    .mockImplementationOnce(async (change, opts) => {
      undo = svc.undoRemoval({ id: ID });
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      await run(change, opts);
      throw offline();
    })
    .mockRejectedValue(offline());
  await svc.write(op({ kind: "remove", name: "Phone" }), { id: ID });
  await undo;
  expect(tab(b)).toEqual([H, ["Email", "e"]]);
  now += 2 * 24 * 60 * 60 * 1000;
  calls.mockRestore();
  await serviceFor(b, () => now).retry();
  expect(tab(b)).toEqual([H, ["Phone", "1"], ["Email", "e"]]);
});

it("a change made for another tracker is refused", async () => {
  fakeBrowser.reset();
  const { b, svc } = await start();
  expect(
    await svc.write(setValue("GitHub", "x"), { tracker: "another" }),
  ).toMatchObject({ status: "failed", error: { code: "Conflict" } });
  expect(tab(b)).toBeUndefined();
  expect((await snap()).pendingWrites).toBe(0);
});
