import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError, unsentError } from "@/errors";
import { must } from "@@/test/helpers/must";
import { until } from "@@/test/helpers/until";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import type { TrackerBackend } from "@/backends/types";
import { MAX_ATTEMPTS } from "./contract/outcomes";
import { WriteQueue } from "./queue/queue";
import { TrackerService } from "./tracker-service";
import {
  deferred,
  seeded,
  serviceFor,
  stored,
} from "@@/test/helpers/tracker-service";

/** A factory whose handle disappears once invalidate() runs (as after disconnect). */
function switchable(b: TrackerBackend) {
  let on = true;
  const factory = fixedFactory(null);
  factory.current = async () =>
    on
      ? {
          backend: b,
          kind: "google-sheets",
          config: { type: "google-sheets", id: "m1" },
          source: { id: "m1", name: "Mem" },
        }
      : null;
  factory.invalidate = () => {
    on = false;
  };
  return factory;
}

describe("TrackerService robustness (T19)", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });
  const insert = (company: string) =>
    ({ type: "insertRow", fields: { company, title: "T" } }) as const;
  const DAY = 24 * 60 * 60 * 1000;
  const queueLen = async () =>
    (await new WriteQueue({ now: () => 1 }).load()).length;

  it("two concurrent loads read the backend once", async () => {
    const b = await seeded();
    const spy = vi.spyOn(b, "load");
    const svc = serviceFor(b);
    const [x, y] = await Promise.all([svc.load(), svc.load()]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(x).toStrictEqual(y);
    await svc.load();
    expect(spy).toHaveBeenCalledTimes(2); // not shared once settled
  });

  it("tracker.load within 30 s serves the stored copy and tracker.refresh always reads", async () => {
    const b = await seeded();
    const spy = vi.spyOn(b, "load");
    let t = 1000;
    const svc = serviceFor(b, () => t);
    await svc.load({ maxAgeMs: 30_000 });
    t = 20_000;
    const cached = await svc.load({ maxAgeMs: 30_000 });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(cached.loadedAt).toBe(1000);
    await svc.load({ maxAgeMs: 0 });
    expect(spy).toHaveBeenCalledTimes(2);
    t = 20_000 + 30_000;
    await svc.load({ maxAgeMs: 30_000 });
    expect(spy).toHaveBeenCalledTimes(3); // exactly 30 s old is not fresh
  });

  it("a refresh arriving during a cache-eligible load still reads", async () => {
    const b = await seeded();
    const hold = deferred();
    const spy = vi.spyOn(b, "load");
    spy.mockImplementationOnce(async () => {
      await hold.promise;
      return {
        schema: {} as never,
        rows: [],
        unknownLabels: [],
        details: [],
      };
    });
    const svc = serviceFor(b);
    const first = svc.load({ maxAgeMs: 30_000 });
    const refresh = svc.load({ maxAgeMs: 0 });
    hold.resolve();
    await Promise.all([first, refresh]);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("a stale or failed snapshot is never served from cache", async () => {
    const b = await seeded();
    const spy = vi.spyOn(b, "load");
    const svc = serviceFor(b);
    b.failNext("Offline");
    const bad = await svc.load({ maxAgeMs: 30_000 });
    expect(bad.error?.code).toBe("Offline");
    const good = await svc.load({ maxAgeMs: 30_000 });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(good.error).toBeUndefined();
    // A stale snapshot with its error removed is still not served.
    await fakeBrowser.storage.local.set({
      "sh:snapshot": { ...good, stale: true },
    });
    await svc.load({ maxAgeMs: 30_000 });
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it("pending writes or another tracker's snapshot are never served from cache", async () => {
    const b = await seeded();
    const spy = vi.spyOn(b, "load");
    const svc = serviceFor(b);
    const good = await svc.load();
    await new WriteQueue({ now: () => 1 }).push(insert("Q"));
    await svc.load({ maxAgeMs: 30_000 });
    expect(spy).toHaveBeenCalledTimes(2);
    await new WriteQueue({ now: () => 1 }).clear();
    await fakeBrowser.storage.local.set({
      "sh:snapshot": { ...good, source: { id: "other", name: "O" } },
    });
    await svc.load({ maxAgeMs: 30_000 });
    expect(spy).toHaveBeenCalledTimes(3);
  });

  /**
   * Holds the chain with a blocked load, queues `Stuck` behind it, lets `prep`
   * adjust the stored entry, then releases and returns the Stuck write's
   * outcome after Next ran.
   */
  async function stuckThenNext(
    prep: (id: string) => Promise<void>,
    now: () => number = () => 1000,
  ) {
    const b = await seeded();
    const hold = deferred();
    vi.spyOn(b, "load").mockImplementationOnce(async () => {
      await hold.promise;
      return {
        schema: {} as never,
        rows: [],
        unknownLabels: [],
        details: [],
      };
    });
    vi.spyOn(b, "insertRow").mockRejectedValueOnce(new TrackerError("Offline"));
    const svc = serviceFor(b, now);
    const loading = svc.load();
    const stuck = svc.write(insert("Stuck"));
    await until(async () => expect(await queueLen()).toBe(1));
    const [entry] = await new WriteQueue({ now: () => 1 }).load();
    await prep(must(entry).id);
    const next = svc.write(insert("Next"));
    hold.resolve();
    await loading;
    return { stuck: await stuck, next: await next, svc };
  }

  it("an entry that failed 20 times is dropped as failed and the next entry runs", async () => {
    const { stuck, next, svc } = await stuckThenNext(async (id) => {
      const q = new WriteQueue({ now: () => 1000 });
      for (let i = 0; i < 20; i++) await q.bump(id);
    });
    expect(stuck).toMatchObject({
      status: "failed",
      error: { code: "Offline" },
    });
    expect(next.status).toBe("done");
    expect(await queueLen()).toBe(0);
    expect((await svc.load()).rows.map((r) => r.company)).toEqual(["Next"]);
  });

  it("25 page-load retries while signed out drop nothing and burn no attempt", async () => {
    const b = await seeded();
    const q = new WriteQueue({ now: () => 1000 });
    await q.push(insert("Waiting"));
    const insertRow = vi
      .spyOn(b, "insertRow")
      .mockRejectedValue(unsentError("AuthExpired", "Not signed in to Google"));
    const svc = serviceFor(b);
    for (let i = 0; i < 25; i++) await svc.retry();
    expect(insertRow).toHaveBeenCalledTimes(25);
    const [entry, ...rest] = await q.load();
    expect(rest).toEqual([]);
    expect(entry?.attempts).toBe(0);
    expect(entry?.held).toBe(true);
    const snap = await svc.load();
    expect(snap.pending?.[0]).toMatchObject({ attempts: 0, held: true });
    expect(snap.pendingWrites).toBe(1);
    expect(snap.droppedWrites).toBe(0);
    // Signed in again: the write goes through.
    insertRow.mockRestore();
    await svc.retry();
    expect(await queueLen()).toBe(0);
  });

  it("a signed-out retry that did send a request still counts an attempt", async () => {
    const b = await seeded();
    const q = new WriteQueue({ now: () => 1000 });
    await q.push(insert("Rejected"));
    vi.spyOn(b, "insertRow").mockRejectedValue(new TrackerError("AuthExpired"));
    const svc = serviceFor(b);
    await svc.retry();
    expect((await q.load())[0]?.attempts).toBe(1);
  });

  it("a signed-out try at the attempt cap keeps the entry", async () => {
    const b = await seeded();
    const q = new WriteQueue({ now: () => 1000 });
    const { id } = await q.push(insert("Waiting"));
    for (let i = 0; i < MAX_ATTEMPTS; i++) await q.bump(id);
    vi.spyOn(b, "insertRow").mockRejectedValue(
      unsentError("AuthExpired", "Not signed in to Google"),
    );
    await serviceFor(b).retry();
    expect(await q.load()).toMatchObject([
      { id, attempts: MAX_ATTEMPTS, held: true },
    ]);
    expect(await q.dropped()).toBe(0);
  });

  it("an entry dropped at the attempt cap is counted in the snapshot until the queue is cleared", async () => {
    const { stuck, svc } = await stuckThenNext(async (id) => {
      const q = new WriteQueue({ now: () => 1000 });
      for (let i = 0; i < 20; i++) await q.bump(id);
    });
    expect(stuck.status).toBe("failed");
    expect((await svc.load()).droppedWrites).toBe(1);
    await svc.discardPending();
    expect((await svc.load()).droppedWrites).toBe(0);
  });

  it("an entry with 19 failures is kept and blocks the rest", async () => {
    const b = await seeded();
    const q = new WriteQueue({ now: () => 1000 });
    const old = await q.push(insert("Stuck"));
    for (let i = 0; i < 19; i++) await q.bump(old.id);
    vi.spyOn(b, "insertRow").mockRejectedValueOnce(new TrackerError("Offline"));
    const out = await serviceFor(b).write(insert("Next"));
    expect(out.status).toBe("queued");
    expect(await queueLen()).toBe(2);
  });

  it("an entry older than 7 days is dropped as failed", async () => {
    let t = 1000;
    const { stuck, next } = await stuckThenNext(
      async () => {
        t = 1000 + 7 * DAY + 1;
      },
      () => t,
    );
    expect(stuck).toMatchObject({
      status: "failed",
      error: { code: "Offline" },
    });
    expect(next.status).toBe("done");
    expect(await queueLen()).toBe(0);
  });

  it("an entry exactly 7 days old is kept", async () => {
    const b = await seeded();
    await new WriteQueue({ now: () => 1000 }).push(insert("Edge"));
    vi.spyOn(b, "insertRow").mockRejectedValueOnce(new TrackerError("Offline"));
    const out = await serviceFor(b, () => 1000 + 7 * DAY).write(insert("Next"));
    expect(out.status).toBe("queued");
    expect(await queueLen()).toBe(2);
  });

  it("disconnect keeps everything while changes wait, unless they may be lost", async () => {
    const b = await seeded();
    const svc = serviceFor(b);
    await svc.load();
    vi.spyOn(b, "insertRow").mockRejectedValue(
      new TrackerError("Offline", "x"),
    );
    await svc.write({ type: "insertRow", fields: { company: "A", title: "" } });
    await expect(
      svc.disconnect({ discardPending: false }),
    ).rejects.toMatchObject({ code: "PendingWrites" });
    expect((await stored())?.pendingWrites).toBe(1);
    expect((await svc.disconnect({ discardPending: true })).backend).toBeNull();
    expect((await stored())?.pendingWrites).toBe(0);
  });

  it("disconnect clears config, queue and snapshot", async () => {
    const b = await seeded();
    await b.insertRow({ company: "Acme", title: "T" });
    await fakeBrowser.storage.sync.set({
      "sh:backend": { type: "google-sheets", sheetId: "s1" },
    });
    const factory = fixedFactory({
      backend: b,
      kind: "google-sheets",
      config: { type: "google-sheets", id: "m1" },
      source: { id: "s1", name: "S" },
    });
    const invalidate = vi.spyOn(factory, "invalidate");
    const svc = new TrackerService({ backends: factory, now: () => 1000 });
    await svc.load();
    await new WriteQueue({ now: () => 1 }).push(insert("Q"));
    const snap = await svc.disconnect();
    expect(snap).toMatchObject({
      backend: null,
      source: null,
      rows: [],
      loadedAt: null,
      pendingWrites: 0,
      error: { code: "NotConfigured" },
    });
    expect(await stored()).toStrictEqual(snap);
    expect(
      (await fakeBrowser.storage.sync.get("sh:backend"))["sh:backend"],
    ).toBeUndefined();
    expect(await queueLen()).toBe(0);
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("a load requested after disconnect does not join an earlier load", async () => {
    const b = await seeded();
    await b.insertRow({ company: "Old", title: "T" });
    const hold = deferred();
    const real = b.load.bind(b);
    vi.spyOn(b, "load").mockImplementationOnce(async () => {
      await hold.promise;
      return real();
    });
    const factory = switchable(b);
    const svc = new TrackerService({ backends: factory, now: () => 1000 });
    const first = svc.load();
    const gone = svc.disconnect();
    const after = svc.load();
    hold.resolve();
    expect((await first).rows).toHaveLength(1);
    await gone;
    expect(await after).toMatchObject({
      rows: [],
      error: { code: "NotConfigured" },
    });
  });

  it("a rejecting shared load rejects every joiner and the next call starts fresh", async () => {
    const b = await seeded();
    const factory = switchable(b);
    let fail = true;
    const current = factory.current;
    factory.current = async () => {
      if (fail) throw new TrackerError("Unknown", "boom");
      return current();
    };
    const svc = new TrackerService({ backends: factory, now: () => 1000 });
    const results = await Promise.allSettled([svc.load(), svc.load()]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    fail = false;
    expect((await svc.load()).error).toBeUndefined();
  });

  it("a write racing a disconnect fails NotConfigured and leaves no entry", async () => {
    const b = await seeded();
    const factory = switchable(b);
    const gate = deferred();
    const current = factory.current;
    let first = true;
    factory.current = async () => {
      const h = await current();
      if (first) {
        first = false;
        await gate.promise;
      }
      return h;
    };
    const svc = new TrackerService({ backends: factory, now: () => 1000 });
    const w = svc.write(insert("Racer"));
    await svc.disconnect();
    gate.resolve();
    expect(await w).toMatchObject({
      status: "failed",
      error: { code: "NotConfigured" },
    });
    expect(await queueLen()).toBe(0);
  });

  it("tracker-service.ts imports nothing from backends/google-sheets", () => {
    const src = readFileSync(
      new URL("./tracker-service.ts", import.meta.url),
      "utf8",
    );
    const imports = src.match(/^import[\s\S]*?from\s+"[^"]+";/gm) ?? [];
    expect(imports.length).toBeGreaterThan(3);
    expect(imports.filter((i) => i.includes("google-sheets"))).toEqual([]);
  });
});
