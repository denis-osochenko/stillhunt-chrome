import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError, unsentError } from "../errors";
import { SheetsClient } from "../backends/google-sheets/client";
import { createFakeSheetsApi } from "../../test/fakes/fake-sheets-api";
import { fixedFactory } from "../../test/helpers/fixed-factory";
import { must } from "../../test/helpers/must";
import { STANDARD_COLUMNS } from "../tracker/columns";
import { MemoryBackend } from "../backends/memory";
import type { TrackerBackend } from "../backends/types";
import { rowKey } from "../tracker/keys";
import { createBackendFactory } from "./backend-factory";
import { writeBackendConfig } from "./backend-config";
import { WriteQueue } from "./queue";
import type { FailedWrite, TrackerSnapshot } from "./snapshot";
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

function serviceFor(backend: TrackerBackend, now = () => 1000) {
  return new TrackerService({
    backends: fixedFactory({
      backend,
      kind: "memory",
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
        backends: createBackendFactory({ client }),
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
      sheetId: "s1",
      sheetName: "X",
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
