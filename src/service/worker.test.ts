import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { until } from "@@/test/helpers/until";
import { must } from "@@/test/helpers/must";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { MemoryBackend } from "@/backends/memory";
import {
  CONTENT_SENDER,
  PAGE_SENDER,
  sendAs,
  sendMessagesAs,
} from "@@/test/helpers/rpc";
import { rowKey } from "@/tracker/keys";
import { callRpc, RPC_CALLERS } from "./contract/tracker-rpc";
import type { TrackerSnapshot } from "./contract/snapshot";
import type { WriteOutcome } from "./contract/outcomes";
import { TrackerService } from "./tracker-service";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { writeSnapshot } from "./contract/snapshot";
import { CONTENT_FORCE_MIN_MS, startWorker } from "./worker";

const ref = { key: rowKey("Acme", "Engineer"), rowNumber: 2 };
const snap = { rows: [], pendingWrites: 0 } as unknown as TrackerSnapshot;
const done: WriteOutcome = { status: "done", result: null };

function fakeService() {
  const calls: string[] = [];
  return {
    calls,
    load: vi.fn(async () => {
      calls.push("load");
      return snap;
    }),
    write: vi.fn(async () => done),
    retry: vi.fn(async () => {
      calls.push("retry");
    }),
    create: vi.fn(async () => ({ snapshot: snap, folderMoveFailed: false })),
    open: vi.fn(async () => snap),
    discardPending: vi.fn(async () => {}),
    inspect: vi.fn(async () => {
      throw new TrackerError("Unknown", "Not available yet");
    }),
    disconnect: vi.fn(async () => snap),
    reconnect: vi.fn(async () => snap),
    cancelPending: vi.fn(async () => "cancelled" as const),
    undoRemoval: vi.fn(async () => done),
    ackFailed: vi.fn(async () => {}),
    poll: vi.fn(async () => {}),
  };
}

describe("startWorker", () => {
  beforeEach(() => {
    fakeBrowser.reset();
    sendMessagesAs(PAGE_SENDER);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("retries on start and on the online event", async () => {
    const service = fakeService();
    let online: (() => void) | undefined;
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: (cb) => {
        online = cb;
      },
    });
    expect(service.retry).toHaveBeenCalledTimes(1);
    must(online)();
    expect(service.retry).toHaveBeenCalledTimes(2);
  });

  it("tracker.load and tracker.refresh retry, then load", async () => {
    const service = fakeService();
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    service.calls.length = 0;
    expect(await callRpc("tracker.load", undefined)).toEqual(snap);
    expect(await callRpc("tracker.refresh", undefined)).toEqual(snap);
    expect(service.calls).toEqual(["retry", "load", "retry", "load"]);
  });

  it("tracker.load and tracker.refresh pass the cache age to the service", async () => {
    const service = fakeService();
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    await callRpc("tracker.load", undefined);
    await callRpc("tracker.refresh", undefined);
    expect(service.load.mock.calls).toEqual([
      [{ maxAgeMs: 30_000, live: true }],
      [{ maxAgeMs: 0 }],
    ]);
  });

  it("every write and admin method is refused to a content script", async () => {
    const service = fakeService();
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    for (const rpc of [
      "tracker.load",
      "tracker.refresh",
      "tracker.insertRow",
      "tracker.setStatus",
      "tracker.updateCells",
      "tracker.addLabels",
      "tracker.create",
      "tracker.open",
      "tracker.discardPending",
      "tracker.inspect",
      "tracker.disconnect",
      "tracker.setSetting",
      "tracker.changeDetail",
      "tracker.setStatusMode",
      "tracker.reconnect",
      "tracker.undoStatus",
      "tracker.cancelPending",
      "tracker.ackFailed",
      "auth.changed",
    ])
      expect(await sendAs(CONTENT_SENDER, { rpc, params: {} })).toMatchObject({
        ok: false,
        error: { code: "BadRequest", message: "Not allowed" },
      });
    expect(service.write).not.toHaveBeenCalled();
    expect(service.create).not.toHaveBeenCalled();
    expect(service.open).not.toHaveBeenCalled();
  });

  it("a malformed write never reaches the service", async () => {
    const service = fakeService();
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    const res = await sendAs(PAGE_SENDER, {
      rpc: "tracker.setStatusMode",
      params: { mode: "bogus" },
    });
    expect(res).toMatchObject({ ok: false, error: { code: "BadRequest" } });
    expect(service.write).not.toHaveBeenCalled();
  });

  it("page.load returns no notes, salary, link or extra columns", async () => {
    const service = fakeService();
    service.load.mockResolvedValue({
      ...snap,
      loadedAt: 9,
      rows: [
        {
          ref,
          company: "Acme",
          title: "Engineer",
          link: "https://x.test/j",
          status: ["Saved"],
          addedOn: "2026-11-19",
          salary: "100k",
          notes: "private",
          extra: { Referrer: "Bob" },
        },
      ],
    } as unknown as TrackerSnapshot);
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    const res = await sendAs(CONTENT_SENDER, {
      rpc: "page.load",
      params: { force: true },
    });
    expect(res).toEqual({
      ok: true,
      value: {
        rows: [
          {
            company: "Acme",
            title: "Engineer",
            status: ["Saved"],
            addedOn: "2026-11-19",
          },
        ],
        loadedAt: 9,
        freshMinutes: 720,
        tones: {},
      },
    });
    expect(service.load).toHaveBeenLastCalledWith({ maxAgeMs: 0 });
    await sendAs(CONTENT_SENDER, {
      rpc: "page.load",
      params: { force: false },
    });
    expect(service.load).toHaveBeenLastCalledWith({ maxAgeMs: 30_000 });
  });

  it("no answer to a content script has anything of My details (M14)", async () => {
    const MARK = "marker-value";
    const service = fakeService();
    const marked = {
      ...snap,
      loadedAt: 9,
      details: [{ name: MARK, value: MARK }],
      pendingDetails: [{ kind: "set", name: MARK, field: "value", text: MARK }],
      failed: [{ id: "f", type: "detail", key: MARK, company: MARK }],
    } as unknown as TrackerSnapshot;
    service.load.mockResolvedValue(marked);
    await writeSnapshot(marked);
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    const open = Object.entries(RPC_CALLERS)
      .filter(([, callers]) => callers.includes("content"))
      .map(([rpc]) => rpc);
    const params: Record<string, unknown> = {
      "page.load": { force: true },
      "site.health": { siteId: "linkedin", state: "ok" },
      "ui.openBoard": undefined,
      "ui.openOptions": undefined,
    };
    expect(open.sort()).toEqual(Object.keys(params).sort());
    // Twice: the second forced load answers from the stored copy.
    for (const rpc of [...open, ...open]) {
      const res = await sendAs(CONTENT_SENDER, { rpc, params: params[rpc] });
      expect(res).toMatchObject({ ok: true });
      expect(JSON.stringify(res)).not.toContain(MARK);
    }
  });

  describe("page.load force limit", () => {
    const stored = {
      rows: [],
      pendingWrites: 0,
      loadedAt: 7,
      error: { code: "Network", message: "offline" },
    } as unknown as TrackerSnapshot;
    const setup = () => {
      const service = fakeService();
      let t = 0;
      startWorker({
        service,
        openOptions: async () => {},
        openBoard: async () => {},
        onOnline: () => {},
        now: () => t,
      });
      return { service, at: (n: number) => void (t = n) };
    };
    const force = (sender = CONTENT_SENDER) =>
      sendAs(sender, { rpc: "page.load", params: { force: true } });

    it("serves the stored copy (error included) inside the window, reads again after", async () => {
      await writeSnapshot(stored);
      const { service, at } = setup();
      await force();
      expect(service.load).toHaveBeenCalledTimes(1);
      at(CONTENT_FORCE_MIN_MS - 1);
      const res = await force();
      expect(service.load).toHaveBeenCalledTimes(1);
      expect(res).toMatchObject({
        ok: true,
        value: { loadedAt: 7, error: { code: "Network" } },
      });
      at(CONTENT_FORCE_MIN_MS);
      await force();
      expect(service.load).toHaveBeenCalledTimes(2);
      expect(service.load).toHaveBeenLastCalledWith({ maxAgeMs: 0 });
    });

    it("falls through to a 30 s load with no stored snapshot", async () => {
      const { service, at } = setup();
      await force();
      at(10);
      await force();
      expect(service.load).toHaveBeenLastCalledWith({ maxAgeMs: 30_000 });
    });

    it("never limits a page caller", async () => {
      const { service } = setup();
      await force(PAGE_SENDER);
      await force(PAGE_SENDER);
      expect(service.load).toHaveBeenCalledTimes(2);
      expect(service.load).toHaveBeenLastCalledWith({ maxAgeMs: 0 });
    });
  });

  it("site.health stores the state with a timestamp", async () => {
    const service = fakeService();
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
      now: () => 1234,
    });
    const res = await sendAs(CONTENT_SENDER, {
      rpc: "site.health",
      params: { siteId: "linkedin", state: "layout-changed" },
    });
    expect(res).toEqual({ ok: true, value: undefined });
    expect(await fakeBrowser.storage.local.get("sh:siteHealth")).toEqual({
      "sh:siteHealth": { linkedin: { state: "layout-changed", at: 1234 } },
    });
  });

  it("site.health drops the old single record on the first write", async () => {
    startWorker({
      service: fakeService(),
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
      now: () => 3,
    });
    await fakeBrowser.storage.local.set({
      "sh:siteHealth": { siteId: "linkedin", state: "ok", at: 1 },
    });
    await sendAs(CONTENT_SENDER, {
      rpc: "site.health",
      params: { siteId: "linkedin", state: "layout-changed" },
    });
    expect(await fakeBrowser.storage.local.get("sh:siteHealth")).toEqual({
      "sh:siteHealth": { linkedin: { state: "layout-changed", at: 3 } },
    });
  });

  it("site.health for a site not in the catalog is BadRequest and stores nothing", async () => {
    startWorker({
      service: fakeService(),
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    const res = await sendAs(CONTENT_SENDER, {
      rpc: "site.health",
      params: { siteId: "nowhere", state: "ok" },
    });
    expect(res).toMatchObject({ ok: false, error: { code: "BadRequest" } });
    expect(await fakeBrowser.storage.local.get("sh:siteHealth")).toEqual({});
  });

  it("tracker.inspect and tracker.disconnect reach the service", async () => {
    const service = fakeService();
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    expect(await callRpc("tracker.disconnect", undefined)).toEqual(snap);
    await callRpc("tracker.disconnect", { discardPending: false });
    expect(service.disconnect.mock.calls).toEqual([
      [undefined],
      [{ discardPending: false }],
    ]);
    await expect(
      callRpc("tracker.inspect", {
        type: "excel",
        fileId: "1AbCdEfGhIjKlMnOp",
      }),
    ).rejects.toMatchObject({ code: "Unknown" });
    expect(service.inspect).toHaveBeenCalledWith({
      type: "excel",
      fileId: "1AbCdEfGhIjKlMnOp",
    });
  });

  it("tracker.setSetting writes a setSetting op and tracker.reconnect reaches the service", async () => {
    const service = fakeService();
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    await callRpc("tracker.setSetting", { key: "freshHours", value: "24" });
    expect(service.write).toHaveBeenCalledWith({
      type: "setSetting",
      key: "freshHours",
      value: "24",
    });
    expect(await callRpc("tracker.reconnect", undefined)).toEqual(snap);
    expect(service.reconnect).toHaveBeenCalledTimes(1);
  });

  it("maps each write RPC to its WriteOp", async () => {
    const service = fakeService();
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    const changes = { Notes: "hi" };
    const expected = { Notes: "" };
    expect(
      await callRpc("tracker.insertRow", {
        company: "Acme",
        title: "Engineer",
      }),
    ).toEqual(done);
    await callRpc("tracker.setStatus", {
      ref,
      label: "Applied",
      expected: ["Saved"],
    });
    await callRpc("tracker.updateCells", { ref, changes, expected });
    await callRpc("tracker.setStatusMode", { mode: "history" });
    await callRpc("tracker.addLabels", {
      defs: [{ label: "Phone", category: "In progress" }],
    });
    expect(service.write.mock.calls).toEqual([
      [{ type: "insertRow", fields: { company: "Acme", title: "Engineer" } }],
      [{ type: "setStatus", ref, label: "Applied", expected: ["Saved"] }],
      [{ type: "updateCells", ref, changes, expected }],
      [{ type: "setStatusMode", mode: "history" }],
      [
        {
          type: "addLabels",
          defs: [{ label: "Phone", category: "In progress" }],
        },
      ],
    ]);
  });

  it("tracker.changeDetail passes the change whole, under the op's own type and the page's id", async () => {
    const service = fakeService();
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    const change = {
      kind: "set",
      name: "GitHub",
      field: "value",
      text: "gh",
    } as const;
    const id = "123e4567-e89b-42d3-a456-426614174000";
    const tracker = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdEf";
    expect(
      await callRpc("tracker.changeDetail", {
        id,
        tracker,
        change,
      }),
    ).toEqual(done);
    expect(service.write.mock.calls).toEqual([
      [
        { type: "changeDetail", change },
        { id, tracker },
      ],
    ]);
    expect(await callRpc("tracker.undoRemoval", { id })).toEqual(done);
    expect(service.undoRemoval).toHaveBeenCalledWith({ id });
  });

  it("tracker.undoStatus runs the undoStatus op", async () => {
    const service = fakeService();
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    const params = {
      ref,
      undo: { kind: "restore" as const, previousCell: "Saved" },
      updatedOn: "",
      expected: ["Applied"],
    };
    expect(await callRpc("tracker.undoStatus", params)).toEqual(done);
    expect(service.write.mock.calls).toEqual([
      [{ type: "undoStatus", ...params }],
    ]);
  });

  it("tracker.cancelPending and tracker.ackFailed route to the service", async () => {
    const service = fakeService();
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    const id = "123e4567-e89b-42d3-a456-426614174000";
    expect(await callRpc("tracker.cancelPending", { id })).toBe("cancelled");
    expect(service.cancelPending).toHaveBeenCalledWith({ id });
    expect(await callRpc("tracker.ackFailed", { ids: [id] })).toBeUndefined();
    expect(service.ackFailed).toHaveBeenCalledWith({ ids: [id] });
  });

  it("cleans up once storage is protected, and survives a failure", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const cleanUp = vi.fn(async () => {
      throw new Error("no database");
    });
    const start = (ok: boolean) =>
      startWorker({
        service: fakeService(),
        openOptions: async () => {},
        openBoard: async () => {},
        onOnline: () => {},
        ready: async () => ok,
        cleanUp,
      });
    start(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(cleanUp).not.toHaveBeenCalled();
    start(true);
    await until(() => expect(warn).toHaveBeenCalled());
    expect(cleanUp).toHaveBeenCalledTimes(1);
  });

  it("tracker.poll reaches the service", async () => {
    const service = fakeService();
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    await callRpc("tracker.poll", undefined);
    expect(service.poll).toHaveBeenCalledTimes(1);
    expect(service.load).not.toHaveBeenCalled();
  });

  it("ui.openOptions opens the options page", async () => {
    const service = fakeService();
    const openOptions = vi.fn(async () => {});
    const openBoard = vi.fn(async () => {});
    startWorker({ service, openOptions, openBoard, onOnline: () => {} });
    await callRpc("ui.openOptions", undefined);
    expect(openOptions).toHaveBeenCalledTimes(1);
    expect(openBoard).not.toHaveBeenCalled();
    sendMessagesAs(CONTENT_SENDER);
    await callRpc("ui.openBoard", undefined);
    expect(openBoard).toHaveBeenCalledTimes(1);
  });

  it("a start-up retry failure does not escape", async () => {
    const service = fakeService();
    service.retry.mockRejectedValueOnce(new Error("storage down"));
    expect(() =>
      startWorker({
        service,
        openOptions: async () => {},
        openBoard: async () => {},
        onOnline: () => {},
      }),
    ).not.toThrow();
    await Promise.resolve();
  });

  it("end to end: an insertRow RPC reaches a real service and the snapshot", async () => {
    const backend = new MemoryBackend(undefined, { today: () => "2026-11-19" });
    await backend.ensureSchema();
    const service = new TrackerService({
      backends: fixedFactory({
        backend,
        kind: "google-sheets",
        config: { type: "google-sheets", id: "m1" },
        source: null,
      }),
      now: () => 5,
    });
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    const out = await callRpc("tracker.insertRow", {
      company: "Acme",
      title: "Engineer",
    });
    expect(out).toEqual({ status: "done", result: ref });
    const loaded = await callRpc("tracker.load", undefined);
    expect(loaded.rows.map((r) => r.company)).toEqual(["Acme"]);
  });

  it("tracker.create, tracker.open and tracker.discardPending reach the service", async () => {
    const service = fakeService();
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    const c = { type: "google-sheets", statusMode: "single" } as const;
    const o = {
      type: "google-sheets",
      fileId: "1AbCdEfGhIjKlMnOp",
      name: "n",
    } as const;
    expect(await callRpc("tracker.create", c)).toEqual({
      snapshot: snap,
      folderMoveFailed: false,
    });
    expect(await callRpc("tracker.open", o)).toEqual(snap);
    await callRpc("tracker.discardPending", undefined);
    expect(service.create).toHaveBeenCalledWith(c);
    expect(service.open).toHaveBeenCalledWith(o);
    expect(service.discardPending).toHaveBeenCalledTimes(1);
  });

  it("auth.changed invalidates the backend cache before it reloads", async () => {
    const service = fakeService();
    const invalidate = vi.fn(() => {
      service.calls.push("invalidate");
    });
    startWorker({
      service,
      invalidate,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    service.calls.length = 0;
    await callRpc("auth.changed", { signedIn: true });
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(service.calls).toEqual(["invalidate", "retry", "load"]);
  });

  it("auth.changed retries a queued AuthExpired write", async () => {
    const backend = new MemoryBackend(undefined, { today: () => "2026-11-19" });
    await backend.ensureSchema();
    let expired = true;
    const real = backend.insertRow.bind(backend);
    vi.spyOn(backend, "insertRow").mockImplementation((f) =>
      expired ? Promise.reject(new TrackerError("AuthExpired")) : real(f),
    );
    const service = new TrackerService({
      backends: fixedFactory({
        backend,
        kind: "google-sheets",
        config: { type: "google-sheets", id: "m1" },
        source: null,
      }),
      now: () => 5,
    });
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
    const out = await callRpc("tracker.insertRow", {
      company: "Acme",
      title: "Engineer",
    });
    expect(out.status).toBe("queued");
    expired = false;
    const after = await callRpc("auth.changed", { signedIn: true });
    expect(after).toBeUndefined();
    // Read storage directly: a later tracker.load would retry on its own.
    const local = await fakeBrowser.storage.local.get([
      "sh:queue",
      "sh:snapshot",
    ]);
    expect(local["sh:queue"]).toEqual([]);
    const snapshot = local["sh:snapshot"] as TrackerSnapshot;
    expect(snapshot.pendingWrites).toBe(0);
    expect(snapshot.rows.map((r) => r.company)).toEqual(["Acme"]);
  });
  describe("while storage cannot be restricted", () => {
    const MSG = `${PRODUCT_NAME} could not protect its stored data. Restart Chrome and try again.`;

    it("every handler but ui.openOptions refuses, drops the snapshot once and keeps the queue", async () => {
      await fakeBrowser.storage.local.set({
        "sh:snapshot": snap,
        "sh:removed": [{ id: "r" }],
        "sh:queue": [{ id: "q" }],
      });
      const service = fakeService();
      const openOptions = vi.fn(async () => {});
      const ready = vi.fn(async () => false);
      startWorker({
        service,
        openOptions,
        openBoard: async () => {},
        onOnline: () => {},
        ready,
      });
      await new Promise((r) => setTimeout(r, 0));
      for (const [rpc, params] of [
        ["tracker.load", undefined],
        ["tracker.refresh", undefined],
        ["page.load", { force: false }],
        ["tracker.setStatusMode", { mode: "single" }],
        ["tracker.disconnect", undefined],
        ["site.health", { siteId: "linkedin", state: "ok" }],
        ["auth.changed", { signedIn: true }],
      ] as const) {
        const res = await sendAs(PAGE_SENDER, { rpc, params });
        expect(res).toMatchObject({
          ok: false,
          error: { code: "Unknown", message: MSG },
        });
      }
      expect(
        (await sendAs(PAGE_SENDER, {
          rpc: "ui.openOptions",
          params: undefined,
        })) as object,
      ).toMatchObject({ ok: true });
      expect(openOptions).toHaveBeenCalled();
      expect(service.load).not.toHaveBeenCalled();
      expect(service.write).not.toHaveBeenCalled();
      expect(service.retry).not.toHaveBeenCalled();
      const local = await fakeBrowser.storage.local.get(null);
      expect(local["sh:snapshot"]).toBeUndefined();
      expect(local["sh:removed"]).toBeUndefined();
      expect(local["sh:queue"]).toEqual([{ id: "q" }]);
    });

    it("drops the snapshot at start, with no RPC, and keeps the queue", async () => {
      await fakeBrowser.storage.local.set({
        "sh:snapshot": snap,
        "sh:removed": [{ id: "r" }],
        "sh:queue": [{ id: "q" }],
      });
      const service = fakeService();
      startWorker({
        service,
        openOptions: async () => {},
        openBoard: async () => {},
        onOnline: () => {},
        ready: async () => false,
      });
      await new Promise((r) => setTimeout(r, 0));
      const local = await fakeBrowser.storage.local.get(null);
      expect(local["sh:snapshot"]).toBeUndefined();
      expect(local["sh:removed"]).toBeUndefined();
      expect(local["sh:queue"]).toEqual([{ id: "q" }]);
      expect(service.retry).not.toHaveBeenCalled();
    });

    it("works again once ready() turns true, and the queued write drains", async () => {
      const service = fakeService();
      let ok = false;
      startWorker({
        service,
        openOptions: async () => {},
        openBoard: async () => {},
        onOnline: () => {},
        ready: async () => ok,
      });
      await expect(callRpc("tracker.load", undefined)).rejects.toThrow(MSG);
      ok = true;
      service.calls.length = 0;
      expect(await callRpc("tracker.load", undefined)).toEqual(snap);
      expect(service.calls).toEqual(["retry", "load"]);
    });
  });
});
