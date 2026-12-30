import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError } from "@/errors";
import type { MemoryBackend } from "@/backends/memory";
import type { WriteOp } from "@/backends/types";
import type { DetailChange } from "@/tracker/details";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { must } from "@@/test/helpers/must";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";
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
        { kind: "set", name: "GitHub", field: "value", text: "one" },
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
      { kind: "restore", name: "Phone", value: "1" },
    ]);
    await serviceFor(b).retry();
    expect(tab(b)).toEqual(ROWS);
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

describe("changes that need a waiting rename", () => {
  beforeEach(() => fakeBrowser.reset());

  it("never reach the row that has the name now", async () => {
    const { b, svc } = await start();
    edited(b, [H, ["Phone", "1"], ["GitHub", "gh"]]);
    await svc.load();
    offlineOnce(b);
    await svc.write(
      op({ kind: "set", name: "Phone", field: "name", text: "Mobile" }),
    );
    offlineOnce(b);
    await svc.write(setValue("Mobile", "111"));
    const theirs = [H, ["GitHub", "gh"], ["Mobile", "999 precious"]];
    edited(b, theirs);
    await svc.retry();
    expect(tab(b)).toEqual(theirs);
    const error = { message: "“Phone” is no longer in your sheet." };
    expect(await failed()).toMatchObject([
      { company: "Phone", error },
      { company: "Phone", gave: "Mobile", error },
    ]);
    expect((await snap()).pendingWrites).toBe(0);
  });

  it("go on under the old name when the row kept it", async () => {
    const { b, svc } = await start();
    edited(b, [H, ["Phone", "1"]]);
    await svc.load();
    offlineOnce(b);
    await svc.write(
      op({ kind: "set", name: "Phone", field: "name", text: "Mobile" }),
    );
    offlineOnce(b);
    await svc.write(setValue("Mobile", "111"));
    edited(b, [H, ["Phone", "1"], ["Mobile", "9"]]);
    await svc.retry();
    expect(tab(b)).toEqual([H, ["Phone", "111"], ["Mobile", "9"]]);
    expect(await failed()).toHaveLength(1);
  });

  it("end with a refused new detail", async () => {
    const { b, svc } = await start();
    offlineOnce(b);
    await svc.write(op({ kind: "add", name: "Site", value: "" }));
    offlineOnce(b);
    await svc.write(setValue("Site", "mine"));
    const theirs = [H, ["Site", "theirs"]];
    edited(b, theirs);
    await svc.retry();
    expect(tab(b)).toEqual(theirs);
    expect(await failed()).toMatchObject([{ company: "Site", gave: "Site" }]);
  });

  it("are written after it when it goes through", async () => {
    const { b, svc } = await start();
    edited(b, [H, ["Phone", "1"]]);
    offlineOnce(b);
    await svc.write(
      op({ kind: "set", name: "Phone", field: "name", text: "Mobile" }),
    );
    await svc.write(setValue("Mobile", "111"));
    expect(tab(b)).toEqual([H, ["Mobile", "111"]]);
  });

  it("also when they arrive after it was refused", async () => {
    const { b, svc } = await start();
    edited(b, [H, ["Phone", "1"], ["Mobile", "999 precious"]]);
    const error = { code: "Duplicate" };
    const rename = op({
      kind: "set",
      name: "Phone",
      field: "name",
      text: "Mobile",
    });
    expect(await svc.write(rename, { id: ID })).toMatchObject({ error });
    await svc.write(setValue("Mobile", "111"), { after: ID });
    expect(tab(b)).toEqual([H, ["Phone", "111"], ["Mobile", "999 precious"]]);

    const add = op({ kind: "add", name: "Mobile", value: "" });
    const next = "223e4567-e89b-42d3-a456-426614174000";
    expect(await svc.write(add, { id: next })).toMatchObject({ error });
    expect(
      await svc.write(op({ kind: "remove", name: "Mobile" }), { after: next }),
    ).toMatchObject({ status: "failed", error });
    expect(tab(b)).toHaveLength(3);
  });
});

it("a change that builds on one an earlier worker refused goes on under the name the row kept", async () => {
  const { b, svc } = await start();
  edited(b, [H, ["Phone", "1"]]);
  const rename = op({
    kind: "set",
    name: "Phone",
    field: "name",
    text: "Mobile",
  });
  vi.spyOn(b, "changeDetail").mockRejectedValueOnce(
    new TrackerError("Offline", "x"),
  );
  expect(await svc.write(rename, { id: ID })).toMatchObject({
    status: "queued",
  });
  edited(b, [H, ["Phone", "1"], ["Mobile", "theirs"]]);
  await serviceFor(b).retry();
  await serviceFor(b).write(setValue("Mobile", "mine"), { after: ID });
  expect(tab(b)).toEqual([H, ["Phone", "mine"], ["Mobile", "theirs"]]);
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
