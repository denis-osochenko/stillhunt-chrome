import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError, unsentError } from "@/errors";
import { SheetsClient } from "@/backends/google-sheets/client";
import { createFakeSheetsApi } from "@@/test/fakes/sheets/api";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { must } from "@@/test/helpers/must";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { MemoryBackend } from "@/backends/memory";
import type { TrackerBackend } from "@/backends/types";
import { rowKey } from "@/tracker/keys";
import { googleSheetsProvider } from "@/backends/google-sheets/provider";
import { createBackendFactory } from "./backend-factory";
import { writeBackendConfig } from "./backend-config";
import { WriteQueue } from "./queue";
import type { FailedWrite, TrackerSnapshot } from "./contract/snapshot";
import { TrackerService } from "./tracker-service";

const stored = async (): Promise<TrackerSnapshot> =>
  must(
    (await fakeBrowser.storage.local.get("sh:snapshot"))["sh:snapshot"] as
      TrackerSnapshot | undefined,
  );
const storedFailed = async (): Promise<FailedWrite[]> =>
  ((await fakeBrowser.storage.local.get("sh:failed"))["sh:failed"] ??
    []) as FailedWrite[];

async function seeded(): Promise<MemoryBackend> {
  const b = new MemoryBackend(undefined, { today: () => "2026-11-19" });
  await b.ensureSchema();
  return b;
}

function serviceFor(backend: TrackerBackend, now = () => 1000, id = "m1") {
  return new TrackerService({
    backends: fixedFactory({
      backend,
      kind: "google-sheets",
      config: { type: "google-sheets", id },
      source: { name: "Mem", id: "m1" },
    }),
    now,
  });
}

/** Every call fails with Offline while `on`; `undoStatus` is served by `undo`. */
function gated(inner: TrackerBackend, calls: string[] = []) {
  const state = {
    on: false,
    calls,
    block: undefined as Promise<void> | undefined,
    entered: undefined as (() => void) | undefined,
    backend: inner,
  };
  state.backend = new Proxy(inner, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown;
      if (typeof v !== "function" || typeof prop !== "string") return v;
      return async (...args: unknown[]) => {
        if (state.on) throw new TrackerError("Offline");
        if (prop === "insertRow" || prop === "setStatus") {
          state.calls.push(prop);
          state.entered?.();
          await state.block;
        }
        if (prop === "undoStatus") {
          state.calls.push(prop);
          return args[0];
        }
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return state;
}

const row = (company: string) => ({
  type: "insertRow" as const,
  fields: { company, title: "T" },
});

describe("pending and failed writes", () => {
  beforeEach(() => fakeBrowser.reset());

  it("pending is published before the first attempt", async () => {
    const g = gated(await seeded());
    const svc = serviceFor(g.backend);
    await svc.load();
    let release!: () => void;
    g.block = new Promise<void>((r) => (release = r));
    const entered = new Promise<void>((r) => (g.entered = r));
    const out = svc.write(row("Acme"));
    await entered;
    const snap = await stored();
    expect(snap.pendingWrites).toBe(1);
    expect(snap.waitingWrites).toBe(0);
    expect(snap.pending).toMatchObject([
      {
        type: "insertRow",
        key: rowKey("Acme", "T"),
        attempts: 0,
        fields: { company: "Acme", title: "T" },
      },
    ]);
    release();
    expect((await out).status).toBe("done");
  });

  it("pending empties when the drain succeeds", async () => {
    const svc = serviceFor(await seeded());
    await svc.load();
    await svc.write(row("Acme"));
    const snap = await stored();
    expect(snap.pending).toEqual([]);
    expect(snap.pendingWrites).toBe(0);
    expect(snap.rows.map((r) => r.company)).toEqual(["Acme"]);
  });

  it("a success never publishes the entry gone while the rows are still old", async () => {
    const svc = serviceFor(await seeded());
    await svc.load();
    const seen: TrackerSnapshot[] = [];
    const listener = (
      changes: Record<string, { newValue?: unknown } | undefined>,
    ) => {
      const c = changes["sh:snapshot"];
      if (c?.newValue) seen.push(c.newValue as TrackerSnapshot);
    };
    fakeBrowser.storage.local.onChanged.addListener(listener);
    try {
      await svc.write(row("Acme"));
      await svc.write(row("Beta"));
    } finally {
      fakeBrowser.storage.local.onChanged.removeListener(listener);
    }
    expect(seen.length).toBeGreaterThan(0);
    expect(
      seen.some(
        (s) =>
          (s.pending ?? []).length === 0 &&
          !s.rows.some((r) => r.company === "Acme"),
      ),
    ).toBe(false);
  });

  /** Every snapshot stored while `fn` runs, in order. */
  async function snapshotsDuring(fn: () => Promise<unknown>) {
    const seen: TrackerSnapshot[] = [];
    const listener = (
      changes: Record<string, { newValue?: unknown } | undefined>,
    ) => {
      const c = changes["sh:snapshot"];
      if (c?.newValue) seen.push(c.newValue as TrackerSnapshot);
    };
    fakeBrowser.storage.local.onChanged.addListener(listener);
    try {
      await fn();
    } finally {
      fakeBrowser.storage.local.onChanged.removeListener(listener);
    }
    return seen;
  }

  /** A and B queued offline; online, A is written and B throws `fail`. */
  async function aWrittenThenB(fail: TrackerError | undefined) {
    const b = await seeded();
    const g = gated(b);
    const svc = serviceFor(g.backend);
    await svc.load();
    g.on = true;
    await svc.write(row("A"));
    await svc.write(row("B"));
    g.on = false;
    const insert = b.insertRow.bind(b);
    let calls = 0;
    vi.spyOn(b, "insertRow").mockImplementation((f) => {
      if (++calls === 2 && fail) throw fail;
      return insert(f);
    });
    return { b, svc };
  }

  it("a written entry stays pending while a later one fails, without counting as waiting", async () => {
    const { svc } = await aWrittenThenB(new TrackerError("RateLimited"));
    const seen = await snapshotsDuring(() => svc.retry());
    const final = must(seen.at(-1));
    expect(final.pending?.map((p) => p.key)).toEqual([rowKey("B", "T")]);
    const before = seen.slice(0, -1);
    expect(before.length).toBeGreaterThan(0);
    for (const s of before)
      expect(s.pending?.map((p) => p.key)).toContain(rowKey("A", "T"));
    const mid = must(before.at(-1));
    expect(mid.pending?.map((p) => p.key)).toEqual([
      rowKey("A", "T"),
      rowKey("B", "T"),
    ]);
    expect(mid.pendingWrites).toBe(1);
    expect(mid.waitingWrites).toBe(1);
  });

  it("a failed reload keeps the written entry pending until a load succeeds", async () => {
    const { b, svc } = await aWrittenThenB(new TrackerError("RateLimited"));
    const load = b.load.bind(b);
    vi.spyOn(b, "load").mockRejectedValueOnce(new TrackerError("Offline"));
    await svc.retry();
    const snap = await stored();
    expect(snap.stale).toBe(true);
    expect(snap.rows).toEqual([]);
    expect(snap.pending?.map((p) => p.key)).toEqual([
      rowKey("A", "T"),
      rowKey("B", "T"),
    ]);
    expect(snap.pendingWrites).toBe(1);
    vi.spyOn(b, "load").mockImplementation(load);
    const next = await svc.load();
    expect(next.rows.map((r) => r.company)).toEqual(["A"]);
    expect(next.pending?.map((p) => p.key)).toEqual([rowKey("B", "T")]);
  });

  const keys = (s: TrackerSnapshot) => (s.pending ?? []).map((p) => p.key);
  const A = rowKey("A", "T");
  const B = rowKey("B", "T");

  /** A written, B fails, the reload at the end of the drain fails Offline. */
  async function staleAfterWrite() {
    const s = await aWrittenThenB(new TrackerError("RateLimited"));
    const load = s.b.load.bind(s.b);
    const spy = vi.spyOn(s.b, "load");
    spy.mockRejectedValue(new TrackerError("Offline"));
    await s.svc.retry();
    return { ...s, restore: () => spy.mockImplementation(load) };
  }

  it("a written mark survives a later failed load", async () => {
    const { svc } = await staleAfterWrite();
    const snap = await svc.load();
    expect(snap.stale).toBe(true);
    expect(snap.rows).toEqual([]);
    expect(keys(snap)).toEqual([A, B]);
    expect(snap.pending?.[0]?.written).toBe(true);
    expect(snap.pending?.[1]?.written).toBeUndefined();
    expect(snap.pendingWrites).toBe(1);
    expect(snap.waitingWrites).toBe(1);
  });

  it("a written mark survives ackFailed, cancelPending and a new write", async () => {
    const { svc } = await staleAfterWrite();
    await svc.ackFailed({ ids: [] });
    expect(keys(await stored())).toEqual([A, B]);
    const [q] = await new WriteQueue({ now: () => 0 }).load();
    await svc.cancelPending({ id: must(q).id });
    expect(keys(await stored())).toEqual([A]);
    await svc.write(row("C")); // its drain's reload fails too
    const snap = await stored();
    expect(keys(snap)).toEqual([A, rowKey("C", "T")]);
    expect(snap.pendingWrites).toBe(0);
  });

  it("a new instance keeps the mark until its first successful load", async () => {
    const { b, svc, restore } = await staleAfterWrite();
    const [q] = await new WriteQueue({ now: () => 0 }).load();
    await svc.cancelPending({ id: must(q).id });
    restore();
    const second = serviceFor(b);
    await second.ackFailed({ ids: [] });
    expect(keys(await stored())).toEqual([A]);
    const snap = await second.load({ maxAgeMs: 60_000 });
    expect(snap.stale).toBe(false);
    expect(snap.rows.map((r) => r.company)).toEqual(["A"]);
    expect(snap.pending).toEqual([]);
  });

  it("a snapshot of another tracker carries no written mark", async () => {
    const { b, svc } = await staleAfterWrite();
    const snap = await stored();
    await fakeBrowser.storage.local.set({
      "sh:snapshot": { ...snap, source: { name: "Other", id: "o1" } },
    });
    vi.spyOn(b, "load").mockRejectedValue(new TrackerError("Offline"));
    expect(keys(await svc.load())).toEqual([B]);
  });

  it("a written entry is listed once and never counted", async () => {
    const { svc } = await aWrittenThenB(new TrackerError("RateLimited"));
    const seen = await snapshotsDuring(() => svc.retry());
    for (const s of seen) {
      const ids = (s.pending ?? []).map((p) => p.id);
      expect(new Set(ids).size).toBe(ids.length);
      const written = (s.pending ?? []).filter((p) => p.written).length;
      expect((s.pending ?? []).length - written).toBe(s.pendingWrites);
    }
    expect(must(seen.at(-1)).pending?.some((p) => p.written)).toBe(false);
  });

  it("a discarded entry is published with the written one still pending", async () => {
    const { svc } = await aWrittenThenB(new TrackerError("NotFound"));
    const seen = await snapshotsDuring(() => svc.retry());
    const mid = must(seen.at(-2));
    expect(mid.pending?.map((p) => p.key)).toEqual([rowKey("A", "T")]);
    expect(mid.failed?.map((f) => f.key)).toEqual([rowKey("B", "T")]);
  });

  it("entries put on hold are published as held before the final load", async () => {
    const b = await seeded();
    const g = gated(b);
    const svc = serviceFor(g.backend);
    await svc.load();
    g.on = true;
    // Persisted without a drain: the first try then fails for all three.
    const q = new WriteQueue({ now: () => 0 });
    for (const c of ["A", "B", "C"]) await q.push(row(c), undefined);
    const seen = await snapshotsDuring(() => svc.retry());
    const beforeFinal = seen.at(-2);
    expect(beforeFinal?.pending?.map((p) => p.held ?? false)).toEqual([
      false,
      true,
      true,
    ]);
  });

  it("a new service reloads the rows when the stored snapshot still lists a written entry", async () => {
    const b = await seeded();
    const first = serviceFor(b);
    await first.load();
    await b.insertRow({ company: "Acme", title: "T" });
    // A worker died after writing, before the reload: queue empty, rows old.
    const snap = await stored();
    const pending = [
      {
        id: "p1",
        type: "insertRow" as const,
        key: rowKey("Acme", "T"),
        fields: { company: "Acme", title: "T" },
        attempts: 0,
        written: true,
      },
    ];
    await fakeBrowser.storage.local.set({
      "sh:snapshot": { ...snap, pending, pendingWrites: 0, waitingWrites: 0 },
    });
    const second = serviceFor(b);
    const out = await second.load({ maxAgeMs: 60_000 });
    expect(out.rows.map((r) => r.company)).toEqual(["Acme"]);
    expect(out.pending).toEqual([]);
  });

  it("a write queued behind a signed-out one is held too", async () => {
    const b = await seeded();
    vi.spyOn(b, "insertRow").mockRejectedValue(
      unsentError("AuthExpired", "Not signed in to Google"),
    );
    const svc = serviceFor(b);
    await svc.load();
    await svc.write(row("A"));
    await svc.write(row("B"));
    const entries = await new WriteQueue({ now: () => 0 }).load();
    expect(entries.map((e) => [e.attempts, e.held])).toEqual([
      [0, true],
      [0, true],
    ]);
    const snap = await stored();
    expect(snap.pending?.map((p) => p.held)).toEqual([true, true]);
  });

  it("waitingWrites counts the entries that were tried, and those behind them", async () => {
    const g = gated(await seeded());
    const svc = serviceFor(g.backend);
    await svc.load();
    g.on = true;
    await svc.write(row("A"));
    expect((await stored()).waitingWrites).toBe(1);
    await svc.write(row("B"));
    await svc.write(row("C"));
    const snap = await stored();
    expect(snap.pendingWrites).toBe(3);
    expect(snap.waitingWrites).toBe(3);
  });

  it("queued outcome carries the entry id", async () => {
    const g = gated(await seeded());
    const svc = serviceFor(g.backend);
    await svc.load();
    g.on = true;
    const out = await svc.write(row("Acme"));
    const [entry] = await new WriteQueue({ now: () => 0 }).load();
    expect(out).toMatchObject({ status: "queued", id: entry?.id });
    const snap = await stored();
    expect(snap.pending?.map((p) => p.id)).toEqual([entry?.id]);
    expect(snap.pending?.[0]?.attempts).toBe(1);
  });

  it("a failure after queued lands in failed", async () => {
    const b = await seeded();
    const svc = serviceFor(b);
    await svc.load();
    b.failNext("RateLimited");
    const out = await svc.write(row("Globex"));
    expect(out.status).toBe("queued");
    expect(await storedFailed()).toEqual([]);
    b.failNext("Conflict");
    await svc.retry();
    const failed = await storedFailed();
    expect(failed).toMatchObject([
      {
        type: "insertRow",
        key: rowKey("Globex", "T"),
        company: "Globex",
        error: { code: "Conflict" },
        at: 1000,
      },
    ]);
    const snap = await stored();
    expect(snap.failed).toEqual(failed);
    expect(snap.pending).toEqual([]);
  });

  it("a queued change of the details is published, and its later refusal recorded", async () => {
    const g = gated(await seeded());
    const svc = serviceFor(g.backend);
    await svc.load();
    g.on = true;
    const change = { kind: "remove", name: "Phone" } as const;
    const out = await svc.write({ type: "changeDetails", change });
    expect(out.status).toBe("queued");
    expect((await stored()).pending).toMatchObject([
      { type: "changeDetails", change, attempts: 1 },
    ]);
    g.on = false;
    vi.spyOn(g.backend, "changeDetails").mockRejectedValueOnce(
      new TrackerError("RowNotFound", "gone"),
    );
    await svc.retry();
    expect((await stored()).pending).toEqual([]);
    expect(await storedFailed()).toMatchObject([
      { type: "changeDetails", company: "Phone", error: { message: "gone" } },
    ]);
  });

  it("a change whose answer got lost is not made twice by the retry", async () => {
    const b = await seeded();
    const svc = serviceFor(b);
    await svc.load();
    const real = b.changeDetails.bind(b);
    vi.spyOn(b, "changeDetails").mockImplementationOnce(async (c, log) => {
      await real(c, log);
      throw new TrackerError("Offline");
    });
    const change = { kind: "add", name: "Portfolio", value: "x" } as const;
    expect((await svc.write({ type: "changeDetails", change })).status).toBe(
      "queued",
    );
    expect((await stored()).pending).toMatchObject([
      { sent: { removed: null } },
    ]);
    await svc.retry();
    expect(await storedFailed()).toEqual([]);
    const names = (await stored()).details?.map((d) => d.name);
    expect(names?.filter((n) => n === "Portfolio")).toHaveLength(1);
  });

  it("a removal whose worker died before the answer is known to the next worker, with the row it took out", async () => {
    const b = await seeded();
    await serviceFor(b).load();
    const change = { kind: "remove", name: "Phone" } as const;
    const queue = new WriteQueue({ now: () => 1000 });
    const e = await queue.push({ type: "changeDetails", change });
    const removed = await b.changeDetails(change, {
      sent: null,
      sending: (sent) => queue.markSent(e.id, sent),
    });
    expect(removed).toMatchObject({ name: "Phone", after: "Email" });
    const published: TrackerSnapshot["pending"][] = [];
    fakeBrowser.storage.onChanged.addListener((c) => {
      const next = c["sh:snapshot"]?.newValue as TrackerSnapshot | undefined;
      if (next) published.push(next.pending);
    });
    const svc = serviceFor(b);
    await svc.retry();
    expect(await storedFailed()).toEqual([]);
    expect(published).toContainEqual([
      expect.objectContaining({ id: e.id, written: true, sent: { removed } }),
    ]);
    expect((await stored()).details?.map((d) => d.name)).not.toContain("Phone");
  });

  it("a failure someone waits for is not recorded in failed", async () => {
    const b = await seeded();
    const svc = serviceFor(b);
    await svc.load();
    b.failNext("Conflict");
    expect((await svc.write(row("Acme"))).status).toBe("failed");
    expect(await storedFailed()).toEqual([]);
  });

  it("takes the company of a failed move from the stored row", async () => {
    const b = await seeded();
    await b.insertRow({ company: "Acme", title: "T", status: "Saved" });
    const svc = serviceFor(b);
    await svc.load();
    b.failNext("RateLimited");
    await svc.write({
      type: "setStatus",
      ref: { key: rowKey("Acme", "T"), rowNumber: 2 },
      label: "Applied",
      expected: ["Wrong"],
    });
    b.failNext("Conflict");
    await svc.retry();
    expect(await storedFailed()).toMatchObject([
      { type: "setStatus", company: "Acme", key: rowKey("Acme", "T") },
    ]);
  });

  async function failOne(
    svc: TrackerService,
    b: MemoryBackend,
    company: string,
  ) {
    b.failNext("RateLimited");
    await svc.write(row(company));
    b.failNext("Conflict");
    await svc.retry();
  }

  it("failed is capped at 10, newest first", async () => {
    const b = await seeded();
    const svc = serviceFor(b);
    await svc.load();
    for (let i = 0; i < 12; i++) await failOne(svc, b, `C${i}`);
    const failed = (await stored()).failed ?? [];
    expect(failed).toHaveLength(10);
    expect(failed.map((f) => f.company)).toEqual(
      [11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map((i) => `C${i}`),
    );
  });

  it("ackFailed removes ids", async () => {
    const b = await seeded();
    const svc = serviceFor(b);
    await svc.load();
    await failOne(svc, b, "A");
    await failOne(svc, b, "B");
    const [newest, older] = await storedFailed();
    await svc.ackFailed({ ids: [must(newest).id, "unknown"] });
    expect((await storedFailed()).map((f) => f.id)).toEqual([older?.id]);
    expect((await stored()).failed?.map((f) => f.id)).toEqual([older?.id]);
  });

  describe("failed clears", () => {
    const seed = (): Promise<void> =>
      fakeBrowser.storage.local.set({
        "sh:failed": [
          {
            id: "x",
            type: "insertRow",
            key: "k",
            company: "Acme",
            error: { code: "Conflict", message: "m" },
            at: 1,
          },
        ],
      });

    it("on discard", async () => {
      const svc = serviceFor(await seeded());
      await seed();
      await svc.discardPending();
      expect(await storedFailed()).toEqual([]);
      expect((await stored()).failed).toEqual([]);
    });

    it("on disconnect", async () => {
      const svc = serviceFor(await seeded());
      await seed();
      await svc.disconnect();
      expect(await storedFailed()).toEqual([]);
    });

    it("on switch", async () => {
      const api = createFakeSheetsApi({ main: [[...STANDARD_COLUMNS]] });
      const client = new SheetsClient({
        token: async () => "tok",
        dropToken: async () => {},
        fetch: api.fetch,
      });
      const svc = new TrackerService({
        backends: createBackendFactory({
          providers: [googleSheetsProvider(client)],
        }),
        now: () => 1000,
      });
      await seed();
      const snap = await svc.open({
        type: "google-sheets",
        fileId: api.spreadsheetId,
        name: "X",
      });
      expect(await storedFailed()).toEqual([]);
      expect(snap.failed).toEqual([]);
    });
  });

  it("cancelPending removes a waiting entry", async () => {
    const g = gated(await seeded());
    const svc = serviceFor(g.backend);
    await svc.load();
    g.on = true;
    const out = await svc.write(row("Acme"));
    const id = must(out.status === "queued" ? out.id : undefined);
    expect(await svc.cancelPending({ id })).toBe("cancelled");
    expect(await new WriteQueue({ now: () => 0 }).length()).toBe(0);
    const snap = await stored();
    expect(snap.pending).toEqual([]);
    expect(snap.pendingWrites).toBe(0);
    g.on = false;
    await svc.retry();
    expect((await stored()).rows).toEqual([]);
    expect(await storedFailed()).toEqual([]);
  });

  it("cancelPending answers notFound once it ran", async () => {
    const svc = serviceFor(await seeded());
    await svc.load();
    expect(await svc.cancelPending({ id: "nope" })).toBe("notFound");
    const [out, later] = await Promise.all([
      svc.write(row("Acme")),
      svc.write(row("Globex")),
    ]);
    expect(out.status).toBe("done");
    expect(later.status).toBe("done");
    const [q] = await new WriteQueue({ now: () => 0 }).load();
    expect(q).toBeUndefined();
    expect(await svc.cancelPending({ id: "gone" })).toBe("notFound");
  });

  it("cancelPending waits for a running drain", async () => {
    const g = gated(await seeded());
    const svc = serviceFor(g.backend);
    await svc.load();
    let release!: () => void;
    g.block = new Promise<void>((r) => (release = r));
    const entered = new Promise<void>((r) => (g.entered = r));
    const first = svc.write(row("A"));
    await entered;
    const second = svc.write(row("B"));
    await new Promise((r) => setTimeout(r, 0));
    const ids = (await new WriteQueue({ now: () => 0 }).load()).map(
      (e) => e.id,
    );
    const cancel = svc.cancelPending({ id: must(ids[1]) });
    release();
    expect(await cancel).toBe("notFound"); // the drain ran B before the cancel
    expect((await first).status).toBe("done");
    expect((await second).status).toBe("done");
  });

  it("undoStatus runs through the queue in order", async () => {
    const calls: string[] = [];
    const b = await seeded();
    await b.insertRow({ company: "Acme", title: "T", status: "Saved" });
    const g = gated(b, calls);
    const svc = serviceFor(g.backend);
    await svc.load();
    const ref = { key: rowKey("Acme", "T"), rowNumber: 2 };
    g.on = true;
    await svc.write({
      type: "setStatus",
      ref,
      label: "Applied",
      expected: ["Saved"],
    });
    await svc.write({
      type: "undoStatus",
      ref,
      undo: { kind: "restore", previousCell: "Saved" },
      updatedOn: "2026-11-01",
      expected: ["Saved", "Applied"],
    });
    await svc.write({
      type: "undoStatus",
      ref,
      undo: { kind: "removeLast", label: "Applied" },
      updatedOn: "",
      expected: ["Saved", "Applied"],
    });
    expect((await stored()).pending).toMatchObject([
      { type: "setStatus", label: "Applied" },
      { type: "undoStatus", previous: ["Saved"], updatedOn: "2026-11-01" },
      { type: "undoStatus", previous: [], updatedOn: "" },
    ]);
    g.on = false;
    await svc.retry();
    expect(calls).toEqual(["setStatus", "undoStatus", "undoStatus"]);
    expect((await stored()).pending).toEqual([]);
  });

  it("pending lists only entries for the current tracker", async () => {
    const svc = serviceFor(await seeded());
    await svc.load();
    await writeBackendConfig({
      type: "google-sheets",
      id: "s1",
      name: "X",
    });
    const q = new WriteQueue({ now: () => 0 });
    await q.push(row("Other"), "google-sheets:other");
    await q.push(row("Mine"), "google-sheets:s1");
    await svc.load();
    expect((await stored()).pending?.map((p) => p.key)).toEqual([
      rowKey("Mine", "T"),
    ]);
    expect((await stored()).pendingWrites).toBe(2);
  });

  it("drains an entry stamped before the neutral config against the stored sheet shape", async () => {
    const svc = serviceFor(await seeded(), () => 1000, "S");
    await svc.load();
    await fakeBrowser.storage.sync.set({
      "sh:backend": { type: "google-sheets", sheetId: "S", sheetName: "N" },
    });
    await new WriteQueue({ now: () => 0 }).push(
      row("Legacy"),
      "google-sheets:S",
    );
    await svc.retry();
    const snap = await stored();
    expect(snap.pending).toEqual([]);
    expect(snap.rows.map((r) => r.company)).toEqual(["Legacy"]);
  });

  it("a fresh service publishes entries left by an earlier worker", async () => {
    const b = await seeded();
    const g = gated(b);
    const first = serviceFor(g.backend);
    await first.load();
    g.on = true;
    await first.write(row("Acme"));
    // The worker restarts: a new service, the same storage, no waiter.
    const second = serviceFor(g.backend);
    await second.load();
    const snap = await stored();
    expect(snap.pending).toMatchObject([
      { type: "insertRow", key: rowKey("Acme", "T") },
    ]);
    expect(snap.pendingWrites).toBe(1);
    b.failNext("Conflict");
    g.on = false;
    await second.retry();
    expect(await storedFailed()).toMatchObject([
      { company: "Acme", error: { code: "Conflict" } },
    ]);
    expect((await stored()).pending).toEqual([]);
  });

  it("snapshot carries mainTabId from load", async () => {
    const b = await seeded();
    const inner = b.load.bind(b);
    const svc = serviceFor(
      new Proxy(b, {
        get: (t, p, r) =>
          p === "load"
            ? async () => ({ ...(await inner()), mainTabId: 77 })
            : (Reflect.get(t, p, r) as unknown),
      }),
    );
    expect((await svc.load()).mainTabId).toBe(77);
    expect((await stored()).mainTabId).toBe(77);
  });
});
