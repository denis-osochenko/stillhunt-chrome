import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { must } from "@@/test/helpers/must";
import { WriteQueue, type QueueEntry } from "./queue";

const stored = async (): Promise<QueueEntry[] | undefined> =>
  (await fakeBrowser.storage.local.get("sh:queue"))["sh:queue"] as
    QueueEntry[] | undefined;

describe("WriteQueue", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("starts empty", async () => {
    const q = new WriteQueue({ now: () => 1 });
    expect(await q.load()).toEqual([]);
    expect(await q.length()).toBe(0);
  });

  it("push persists an entry under sh:queue with id, op, createdAt and attempts", async () => {
    const q = new WriteQueue({ now: () => 42 });
    const e = await q.push({ type: "setStatusMode", mode: "history" });
    expect(typeof e.id).toBe("string");
    expect(e.id.length).toBeGreaterThan(0);
    expect(e).toEqual({
      id: e.id,
      op: { type: "setStatusMode", mode: "history" },
      createdAt: 42,
      attempts: 0,
    });
    expect(await stored()).toEqual([e]);
    expect(await q.length()).toBe(1);
  });

  it("keeps push order and gives unique ids, also for concurrent pushes", async () => {
    const q = new WriteQueue({ now: () => 1 });
    const [a, b, c] = await Promise.all([
      q.push({ type: "setStatusMode", mode: "history" }),
      q.push({ type: "setStatusMode", mode: "single" }),
      q.push({ type: "addLabels", defs: [] }),
    ]);
    const ids = [must(a).id, must(b).id, must(c).id];
    expect(new Set(ids).size).toBe(3);
    expect((await q.load()).map((e) => e.id)).toEqual(ids);
  });

  it("remove deletes only that entry", async () => {
    const q = new WriteQueue({ now: () => 1 });
    const a = await q.push({ type: "setStatusMode", mode: "history" });
    const b = await q.push({ type: "setStatusMode", mode: "single" });
    await q.remove(a.id);
    expect(await stored()).toEqual([b]);
    await q.remove("missing");
    expect(await stored()).toEqual([b]);
  });

  it("bump increments attempts in storage", async () => {
    const q = new WriteQueue({ now: () => 1 });
    const a = await q.push({ type: "setStatusMode", mode: "history" });
    await q.bump(a.id);
    await q.bump(a.id);
    expect(must((await stored())?.[0]).attempts).toBe(2);
  });

  it("replace stores another op for that entry and keeps the rest of it", async () => {
    const q = new WriteQueue({ now: () => 5 });
    const a = await q.push({ type: "setStatusMode", mode: "single" }, "t");
    const b = await q.push({ type: "setStatusMode", mode: "single" });
    await q.bump(a.id);
    await q.replace(a.id, { type: "setStatusMode", mode: "history" });
    expect(await q.load()).toEqual([
      { ...a, attempts: 1, op: { type: "setStatusMode", mode: "history" } },
      b,
    ]);
  });

  it("hold marks the entry held and leaves attempts alone", async () => {
    const q = new WriteQueue({ now: () => 1 });
    const a = await q.push({ type: "setStatusMode", mode: "history" });
    const b = await q.push({ type: "setStatusMode", mode: "single" });
    await q.hold(a.id);
    expect(await stored()).toEqual([{ ...a, held: true }, b]);
  });

  it("held must be absent or true; anything else drops the entry", async () => {
    const e = {
      id: "h",
      op: { type: "setStatusMode", mode: "history" },
      createdAt: 1,
      attempts: 0,
    };
    await fakeBrowser.storage.local.set({
      "sh:queue": [
        { ...e, id: "t", held: true },
        { ...e, id: "f", held: false },
        { ...e, id: "s", held: "yes" },
        e,
      ],
    });
    const ids = (await new WriteQueue({ now: () => 5 }).load()).map(
      (x) => x.id,
    );
    expect(ids).toEqual(["t", "h"]);
  });

  it("a fresh instance sees entries pushed by another", async () => {
    const a = await new WriteQueue({ now: () => 1 }).push({
      type: "setStatusMode",
      mode: "history",
    });
    const fresh = new WriteQueue({ now: () => 2 });
    expect(await fresh.load()).toEqual([a]);
    await fresh.remove(a.id);
    expect(await new WriteQueue({ now: () => 3 }).length()).toBe(0);
  });

  it("a non-array queue reads as empty and the next write works", async () => {
    await fakeBrowser.storage.local.set({ "sh:queue": { not: "an array" } });
    const q = new WriteQueue({ now: () => 5 });
    expect(await q.load()).toEqual([]);
    const e = await q.push({ type: "setStatusMode", mode: "history" });
    expect(await stored()).toEqual([e]);
  });

  it("a malformed queue entry is dropped, valid ones stay", async () => {
    const good = {
      id: "g",
      op: { type: "setStatusMode", mode: "history" },
      createdAt: 1,
      attempts: 0,
    };
    await fakeBrowser.storage.local.set({
      "sh:queue": [
        good,
        null,
        "x",
        { op: good.op, createdAt: 1 },
        { id: "a", createdAt: 1 },
        { id: "b", op: {}, createdAt: 1 },
        { id: "c", op: good.op },
      ],
    });
    const q = new WriteQueue({ now: () => 5 });
    expect(await q.load()).toEqual([good]);
  });

  it("an entry whose attempts is missing, negative, fractional or not a number is dropped", async () => {
    const base = {
      op: { type: "setStatusMode", mode: "history" },
      createdAt: 1,
    };
    const good = { ...base, id: "g", attempts: 3 };
    await fakeBrowser.storage.local.set({
      "sh:queue": [
        good,
        { ...base, id: "a" },
        { ...base, id: "b", attempts: -1 },
        { ...base, id: "c", attempts: 1.5 },
        { ...base, id: "d", attempts: "2" },
        { ...base, id: "e", attempts: Number.NaN },
      ],
    });
    expect(await new WriteQueue({ now: () => 5 }).load()).toEqual([good]);
  });

  it("drop removes the entry and counts it; clear resets the count", async () => {
    const q = new WriteQueue({ now: () => 5 });
    const a = await q.push({ type: "setStatusMode", mode: "history" });
    const b = await q.push({ type: "setStatusMode", mode: "single" });
    expect(await q.dropped()).toBe(0);
    await q.drop(a.id);
    await q.drop(b.id);
    expect(await q.load()).toEqual([]);
    expect(await q.dropped()).toBe(2);
    await q.clear();
    expect(await q.dropped()).toBe(0);
  });
});
