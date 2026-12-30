import { describe, expect, it, vi } from "vitest";
import { MemoryBackend } from "@/backends/memory";
import { TrackerError } from "@/errors";
import { NOT_CONFIGURED } from "./contract/outcomes";
import type { Access } from "./access";
import type { BackendConfig } from "./backend-config";
import { TrackerConnection, type ConnectionCore } from "./connection";
import { emptySnapshot, type TrackerSnapshot } from "./contract/snapshot";
import type { WriteQueue } from "./queue/queue";
import type { ServiceStores } from "./stores";
import type { BackendFactory, BackendHandle } from "./types";

const counts = { pendingWrites: 0, droppedWrites: 0 };

function memoryStores() {
  let config: BackendConfig | null = null;
  let access: { target: string; access: Access } | null = null;
  let snapshot: TrackerSnapshot | null = null;
  const failedClear = vi.fn(async () => {});
  const removedClear = vi.fn(async () => {});
  const stores: ServiceStores = {
    config: {
      read: async () => config,
      write: async (c) => {
        config = c;
      },
    },
    access: {
      read: async (t) =>
        access && access.target === t ? access.access : "edit",
      write: async (target, a) => {
        access = { target, access: a };
      },
      clear: async () => {
        access = null;
      },
    },
    snapshot: {
      read: async () => snapshot,
      write: async (s) => {
        snapshot = s;
      },
    },
    removed: {
      keep: async () => {},
      find: async () => undefined,
      prune: async () => {},
      clear: removedClear,
    },
    failed: {
      read: async () => [],
      append: async () => {},
      ack: async () => {},
      clear: failedClear,
    },
  };
  return {
    stores,
    failedClear,
    removedClear,
    state: () => ({ config, access, snapshot }),
  };
}

function fakeQueue(length = 0) {
  const q = {
    length: vi.fn(async () => length),
    clear: vi.fn(async () => {}),
    clearDropped: vi.fn(async () => {}),
  };
  return { q, queue: q as unknown as WriteQueue };
}

async function setup(
  opts: { canEdit?: boolean; queued?: number; createFails?: boolean } = {},
) {
  const backend = new MemoryBackend(undefined, { today: () => "2026-11-19" });
  const made: BackendConfig = { type: "google-sheets", id: "new1", name: "N" };
  const handleFor = (config: BackendConfig): BackendHandle => ({
    backend,
    kind: "google-sheets",
    config,
    source: { name: "Mem", id: config.id },
  });
  const invalidate = vi.fn();
  const keepOnly = vi.fn(async (c: BackendConfig | null) => void c);
  const forConfig = vi.fn((c: BackendConfig) => handleFor(c));
  const createBackend = vi.fn(async (...args: [string, unknown]) => {
    void args;
    if (opts.createFails) throw new TrackerError("Offline");
    return made;
  });
  const backends: BackendFactory = {
    current: async () => null,
    forConfig,
    create: createBackend as unknown as BackendFactory["create"],
    moveToFolder: async () => {},
    inspect: () => Promise.reject(new TrackerError("NotConfigured")),
    canEdit: async () => opts.canEdit ?? true,
    watched: () => false,
    changed: async () => false,
    sameFile: async () => undefined,
    rekey: async () => {},
    keepOnly,
    invalidate,
  };
  const mem = memoryStores();
  const { q, queue } = fakeQueue(opts.queued ?? 0);
  const dropInflight = vi.fn();
  const loadNow = vi.fn(async (h: BackendHandle | null) =>
    h === null
      ? emptySnapshot(NOT_CONFIGURED, counts)
      : { ...emptySnapshot(NOT_CONFIGURED, counts), source: h.source },
  );
  const core: ConnectionCore = {
    backends,
    stores: mem.stores,
    queue,
    now: () => 1000,
    serial: (fn) => fn(),
    dropInflight,
    handle: async () => {
      const c = await mem.stores.config.read();
      return c === null ? null : handleFor(c);
    },
    catchUp: loadNow,
    loadNow,
  };
  return {
    conn: new TrackerConnection(core),
    mem,
    q,
    dropInflight,
    loadNow,
    invalidate,
    forConfig,
    createBackend,
    keepOnly,
    backends,
  };
}

describe("TrackerConnection", () => {
  it("create stores config and edit access, then loads", async () => {
    const t = await setup();
    const r = await t.conn.create({ statusMode: "tracker" } as never);
    expect(r.folderMoveFailed).toBe(false);
    expect(t.mem.state().config).toEqual({
      type: "google-sheets",
      id: "new1",
      name: "N",
    });
    expect(t.mem.state().access).toEqual({
      target: "google-sheets:new1",
      access: "edit",
    });
    expect(t.dropInflight).toHaveBeenCalled();
    expect(t.q.clearDropped).toHaveBeenCalled();
    expect(t.mem.failedClear).toHaveBeenCalled();
    expect(t.mem.removedClear).toHaveBeenCalled();
  });

  it("create passes the requested backend type to the factory", async () => {
    const t = await setup();
    await t.conn.create({ type: "memory", statusMode: "tracker" } as never);
    expect(t.createBackend.mock.calls[0]?.[0]).toBe("memory");
  });

  it("create refuses with PendingWrites and stores nothing", async () => {
    const t = await setup({ queued: 2 });
    await expect(
      t.conn.create({ statusMode: "tracker" } as never),
    ).rejects.toMatchObject({ code: "PendingWrites" });
    expect(t.mem.state().config).toBeNull();
    expect(t.q.clear).not.toHaveBeenCalled();
  });

  it("create with discardPending empties the queue of the old tracker", async () => {
    const t = await setup({ queued: 2 });
    await t.conn.create({
      statusMode: "tracker",
      discardPending: true,
    } as never);
    expect(t.q.clear).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["jobs.xlsx", "old"],
    ["other.xlsx", "new"],
  ])(
    "the same file picked as %s leaves the tracker with id %s",
    async (name, id) => {
      const t = await setup();
      await t.mem.stores.config.write({
        type: "excel",
        id: "old",
        name: "jobs.xlsx",
      });
      t.backends.watched = () => true;
      t.backends.sameFile = async () => true;
      await t.conn.open({ type: "excel", fileId: "new", name });
      expect(t.mem.state().config?.id).toBe(id);
    },
  );

  it("open of an editable file stores edit access", async () => {
    const t = await setup();
    const snap = await t.conn.open({
      type: "google-sheets",
      fileId: "f1",
      name: "F",
    });
    expect(snap.source?.id).toBe("f1");
    expect(t.mem.state().config?.id).toBe("f1");
    expect(t.mem.state().access?.access).toBe("edit");
  });

  it("open of a view-only file stores read-only access", async () => {
    const t = await setup({ canEdit: false });
    const seed = new MemoryBackend(undefined, { today: () => "2026-11-19" });
    await seed.ensureSchema();
    t.forConfig.mockImplementation((c) => ({
      backend: seed,
      kind: "google-sheets",
      config: c,
      source: { name: "Mem", id: c.id },
    }));
    await t.conn.open({ type: "google-sheets", fileId: "f2", name: "F" });
    expect(t.forConfig).toHaveBeenCalledWith(expect.anything(), {
      readOnly: true,
    });
    expect(t.mem.state().access).toEqual({
      target: "google-sheets:f2",
      access: "read-only",
    });
  });

  it("open with discardPending clears the queue only after the switch", async () => {
    const t = await setup({ queued: 1 });
    await t.conn.open({
      type: "google-sheets",
      fileId: "f1",
      name: "F",
      discardPending: true,
    });
    expect(t.q.clear).toHaveBeenCalledTimes(1);
  });

  it("disconnect clears queue, config and access, then loads nothing", async () => {
    const t = await setup();
    await t.conn.open({ type: "google-sheets", fileId: "f1", name: "F" });
    const snap = await t.conn.disconnect();
    expect(snap.error?.code).toBe("NotConfigured");
    expect(t.mem.state().config).toBeNull();
    expect(t.mem.state().access).toBeNull();
    expect(t.q.clear).toHaveBeenCalled();
    expect(t.invalidate).toHaveBeenCalled();
    expect(t.loadNow).toHaveBeenLastCalledWith(null);
  });

  it("reconnect without a config throws NotConfigured", async () => {
    const t = await setup();
    await expect(t.conn.reconnect()).rejects.toMatchObject({
      code: "NotConfigured",
    });
  });

  it("reconnect re-stores the checked access", async () => {
    const t = await setup({ canEdit: false });
    await t.mem.stores.config.write({ type: "google-sheets", id: "f3" });
    await t.conn.reconnect();
    expect(t.mem.state().access?.access).toBe("read-only");
    expect(t.invalidate).toHaveBeenCalled();
  });

  it("a failed open keeps the queued writes", async () => {
    const t = await setup({ queued: 1 });
    t.forConfig.mockImplementation((c) => ({
      backend: {
        ensureSchema: () => Promise.reject(new TrackerError("Offline")),
      } as never,
      kind: "google-sheets",
      config: c,
      source: { name: "Mem", id: c.id },
    }));
    await expect(
      t.conn.open({
        type: "google-sheets",
        fileId: "f1",
        name: "F",
        discardPending: true,
      }),
    ).rejects.toMatchObject({ code: "Offline" });
    expect(t.q.clear).not.toHaveBeenCalled();
    expect(t.mem.state().config).toBeNull();
  });

  it("a failed create keeps the queued writes", async () => {
    const t = await setup({ queued: 1, createFails: true });
    await expect(
      t.conn.create({ statusMode: "tracker", discardPending: true } as never),
    ).rejects.toMatchObject({ code: "Offline" });
    expect(t.q.clear).not.toHaveBeenCalled();
    expect(t.mem.state().config).toBeNull();
  });
});
