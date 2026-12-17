import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError, unsentError } from "../errors";
import { SheetsClient } from "../backends/google-sheets/client";
import { createFakeSheetsApi } from "../../test/fakes/fake-sheets-api";
import { must } from "../../test/helpers/must";
import { STANDARD_COLUMNS } from "../tracker/columns";
import { createBackendFactory } from "./backend-factory";
import { fixedFactory } from "../../test/helpers/fixed-factory";
import { MemoryBackend } from "../backends/memory";
import type { TrackerBackend } from "../backends/types";
import { rowKey } from "../tracker/keys";
import { WriteQueue } from "./queue";
import type { TrackerSnapshot } from "./snapshot";
import { TrackerService } from "./tracker-service";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const stored = async (): Promise<TrackerSnapshot | undefined> =>
  (await fakeBrowser.storage.local.get("sh:snapshot"))["sh:snapshot"] as
    TrackerSnapshot | undefined;

async function seeded(): Promise<MemoryBackend> {
  const b = new MemoryBackend(undefined, { today: () => "2026-11-19" });
  await b.ensureSchema();
  return b;
}

/** Wraps a backend so every call fails with Offline while `on` is true. */
function offline(inner: TrackerBackend): {
  backend: TrackerBackend;
  on: boolean;
} {
  const state = { on: true, backend: inner };
  state.backend = new Proxy(inner, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown;
      if (typeof v !== "function") return v;
      return (...args: unknown[]) =>
        state.on
          ? Promise.reject(new TrackerError("Offline"))
          : (v as (...a: unknown[]) => unknown).apply(target, args);
    },
  });
  return state;
}

function serviceFor(
  backend: TrackerBackend | null,
  now = () => 1000,
): TrackerService {
  return new TrackerService({
    backends: fixedFactory(
      backend
        ? { backend, kind: "memory", source: { name: "Mem", id: "m1" } }
        : null,
    ),
    now,
  });
}

describe("TrackerService", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  describe("inspect", () => {
    it("asks the backend factory for a preview of the file", async () => {
      const preview = {
        tab: "Jobs",
        isTracker: false,
        missingColumns: ["Status" as const],
        missingTabs: [],
        dataRows: 2,
        canEdit: true,
      };
      const factory = {
        ...fixedFactory(null),
        inspect: vi.fn(async () => preview),
      };
      const service = new TrackerService({
        backends: factory,
        now: () => 0,
      });
      await expect(service.inspect({ fileId: "f1" })).resolves.toEqual(preview);
      expect(factory.inspect).toHaveBeenCalledWith("f1");
    });
  });

  describe("load", () => {
    it("also stores the minimal page snapshot in session storage", async () => {
      const b = await seeded();
      await b.insertRow({
        company: "Acme",
        title: "Engineer",
        status: "Saved",
        notes: "secret note",
        salary: "123k",
        link: "https://example.com/job/1",
        addedOn: "2026-11-01",
      });
      await serviceFor(b).load();
      const page = (await fakeBrowser.storage.session.get("sh:page"))[
        "sh:page"
      ] as { rows: unknown[] };
      expect(page.rows).toEqual([
        {
          company: "Acme",
          title: "Engineer",
          status: ["Saved"],
          addedOn: "2026-11-01",
        },
      ]);
      expect(JSON.stringify(page)).not.toMatch(/secret|123k|example\.com/);
    });

    it("a raw exception text never reaches sh:page or page.load", async () => {
      const raw = "GET https://sheets.googleapis.com/v4/s secret-token";
      const b = await seeded();
      vi.spyOn(b, "load").mockRejectedValue(new Error(raw));
      const snap = await serviceFor(b).load();
      expect(snap.error?.message).toContain("secret-token");
      const page = (await fakeBrowser.storage.session.get("sh:page"))[
        "sh:page"
      ];
      expect(JSON.stringify(page)).not.toMatch(/secret-token|googleapis/);
      expect((page as { error: { code: string } }).error.code).toBe("Unknown");
    });

    it("a failed local write removes the stale sh:snapshot", async () => {
      const b = await seeded();
      const svc = serviceFor(b);
      await svc.load();
      expect(await stored()).toBeDefined();
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(fakeBrowser.storage.local, "set").mockRejectedValue(
        new Error("QUOTA_BYTES"),
      );
      await svc.load();
      vi.restoreAllMocks();
      expect(await stored()).toBeUndefined();
    });

    it("a quota error on write still returns the snapshot", async () => {
      const b = await seeded();
      const warn = vi.spyOn(console, "error").mockImplementation(() => {});
      const set = vi
        .spyOn(fakeBrowser.storage.local, "set")
        .mockRejectedValue(new Error("QUOTA_BYTES quota exceeded"));
      try {
        const snap = await serviceFor(b).load();
        expect(snap.loadedAt).toBe(1000);
        expect(warn).toHaveBeenCalled();
      } finally {
        set.mockRestore();
        warn.mockRestore();
      }
    });

    it("copies LoadResult.readOnly into the snapshot and keeps it on a stale copy", async () => {
      const b = await seeded();
      const load = b.load.bind(b);
      let readOnly = true;
      b.load = async () => ({
        ...(await load()),
        ...(readOnly ? { readOnly } : {}),
      });
      const w = offline(b);
      w.on = false;
      const svc = serviceFor(w.backend);
      expect((await svc.load()).readOnly).toBe(true);
      w.on = true;
      const stale = await svc.load();
      expect(stale.stale).toBe(true);
      expect(stale.readOnly).toBe(true);
      w.on = false;
      readOnly = false;
      expect((await svc.load()).readOnly).toBe(false);
    });

    it("stores a JSON-safe snapshot under sh:snapshot", async () => {
      const b = await seeded();
      await b.insertRow({
        company: "Acme",
        title: "Engineer",
        status: "Saved",
        addedOn: "2026-11-01",
      });
      const snap = await serviceFor(b).load();
      expect(snap).toMatchObject({
        backend: "memory",
        source: { name: "Mem", id: "m1" },
        loadedAt: 1000,
        stale: false,
        pendingWrites: 0,
        unknownLabels: [],
        readOnly: false,
      });
      expect(snap.error).toBeUndefined();
      expect("error" in snap).toBe(false);
      expect(snap.rows.map((r) => r.company)).toEqual(["Acme"]);
      expect(snap.schema?.columns.Company).toBe(0);
      expect(JSON.parse(JSON.stringify(snap))).toStrictEqual(snap);
      const s = await stored();
      expect(s).toStrictEqual(snap);
      expect(JSON.parse(JSON.stringify(s))).toStrictEqual(s);
    });

    it("keeps the previous rows and marks the snapshot stale when load fails", async () => {
      const b = await seeded();
      await b.insertRow({ company: "Acme", title: "Engineer" });
      let t = 1000;
      const svc = serviceFor(b, () => t);
      const good = await svc.load();
      t = 2000;
      b.failNext("Offline");
      const snap = await svc.load();
      expect(snap.stale).toBe(true);
      expect(snap.error?.code).toBe("Offline");
      expect(snap.rows).toEqual(good.rows);
      expect(snap.schema).toEqual(good.schema);
      expect(snap.loadedAt).toBe(1000);
      expect(await stored()).toStrictEqual(snap);

      // A new worker (fresh instance) also keeps the stored snapshot.
      b.failNext("RateLimited");
      const fresh = await serviceFor(b, () => 3000).load();
      expect(fresh.rows).toEqual(good.rows);
      expect(fresh).toMatchObject({
        stale: true,
        error: { code: "RateLimited" },
      });
    });

    it("uses empty rows and a null schema when load fails with no previous snapshot", async () => {
      const b = await seeded();
      b.failNext("Offline");
      const snap = await serviceFor(b).load();
      expect(snap).toMatchObject({
        backend: "memory",
        rows: [],
        schema: null,
        stale: true,
        loadedAt: null,
      });
      expect(snap.error?.code).toBe("Offline");
      expect(JSON.parse(JSON.stringify(snap))).toStrictEqual(snap);
    });

    it("reports NotConfigured when there is no backend", async () => {
      const snap = await serviceFor(null).load();
      expect(snap).toMatchObject({
        backend: null,
        source: null,
        schema: null,
        rows: [],
        unknownLabels: [],
        loadedAt: null,
        stale: false,
        pendingWrites: 0,
        error: { code: "NotConfigured" },
      });
      expect(await stored()).toStrictEqual(snap);
    });
  });

  describe("write", () => {
    it("applies a write, removes the entry and stores a reloaded snapshot", async () => {
      const b = await seeded();
      const svc = serviceFor(b);
      const out = await svc.write({
        type: "insertRow",
        fields: { company: "Acme", title: "Engineer" },
      });
      expect(out).toEqual({
        status: "done",
        result: { key: rowKey("Acme", "Engineer"), rowNumber: 2 },
      });
      const snap = await stored();
      expect(snap?.rows.map((r) => r.company)).toEqual(["Acme"]);
      expect(snap?.pendingWrites).toBe(0);
      expect(snap?.stale).toBe(false);
      expect(await new WriteQueue({ now: () => 0 }).length()).toBe(0);
    });

    it("keeps a retryable failure queued and applies it on retry", async () => {
      const b = await seeded();
      const svc = serviceFor(b);
      b.failNext("RateLimited");
      const out = await svc.write({
        type: "insertRow",
        fields: { company: "Acme", title: "Engineer" },
      });
      expect(out).toMatchObject({
        status: "queued",
        error: { code: "RateLimited" },
      });
      expect((await stored())?.pendingWrites).toBe(1);
      const [entry] = await new WriteQueue({ now: () => 0 }).load();
      expect(entry?.attempts).toBe(1);

      await svc.retry();
      expect(await new WriteQueue({ now: () => 0 }).length()).toBe(0);
      const snap = await stored();
      expect(snap?.pendingWrites).toBe(0);
      expect(snap?.rows.map((r) => r.company)).toEqual(["Acme"]);
    });

    it("removes the entry and returns failed on Conflict", async () => {
      const b = await seeded();
      await b.insertRow({
        company: "Acme",
        title: "Engineer",
        status: "Saved",
      });
      const svc = serviceFor(b);
      const out = await svc.write({
        type: "setStatus",
        ref: { key: rowKey("Acme", "Engineer"), rowNumber: 2 },
        label: "Applied",
        expected: ["Interview"],
      });
      expect(out).toMatchObject({
        status: "failed",
        error: { code: "Conflict", current: { Status: "Saved" } },
      });
      expect(await new WriteQueue({ now: () => 0 }).length()).toBe(0);
      expect((await stored())?.pendingWrites).toBe(0);
    });

    it("runs writes issued without awaiting one at a time in order", async () => {
      const b = await seeded();
      const svc = serviceFor(b);
      const outs = await Promise.all(
        ["A", "B", "C"].map((c) =>
          svc.write({ type: "insertRow", fields: { company: c, title: "T" } }),
        ),
      );
      expect(outs.map((o) => o.status)).toEqual(["done", "done", "done"]);
      // New rows go in at the top, so the last write is first.
      expect((await stored())?.rows.map((r) => r.company)).toEqual([
        "C",
        "B",
        "A",
      ]);
      expect((await stored())?.pendingWrites).toBe(0);
    });

    it("a blocked entry holds back later entries without breaking order", async () => {
      const b = await seeded();
      const net = offline(b);
      const svc = serviceFor(net.backend);
      const outs = await Promise.all(
        ["A", "B"].map((c) =>
          svc.write({ type: "insertRow", fields: { company: c, title: "T" } }),
        ),
      );
      expect(outs).toMatchObject([
        { status: "queued", error: { code: "Offline" } },
        { status: "queued", error: { code: "Offline" } },
      ]);
      const entries = await new WriteQueue({ now: () => 0 }).load();
      expect(
        entries.map((e) => e.op.type === "insertRow" && e.op.fields.company),
      ).toEqual(["A", "B"]);
      expect(must(entries[0]).attempts).toBeGreaterThanOrEqual(1);
      expect(must(entries[1]).attempts).toBe(0); // never attempted while A is blocked
      expect((await b.load()).rows).toEqual([]);
      expect((await stored())?.pendingWrites).toBe(2);
      net.on = false;
      await svc.retry();
      expect((await stored())?.rows.map((r) => r.company)).toEqual(["B", "A"]);
      expect((await stored())?.pendingWrites).toBe(0);
    });

    it("continues with the next entry after a non-retryable failure", async () => {
      const b = await seeded();
      const svc = serviceFor(b);
      const outs = await Promise.all([
        svc.write({ type: "insertRow", fields: { company: "", title: "T" } }),
        svc.write({ type: "insertRow", fields: { company: "B", title: "T" } }),
      ]);
      expect(outs).toMatchObject([
        { status: "failed", error: { code: "SchemaInvalid" } },
        { status: "done" },
      ]);
    });

    it("returns failed NotConfigured and queues nothing without a backend", async () => {
      const out = await serviceFor(null).write({
        type: "setStatusMode",
        mode: "history",
      });
      expect(out).toMatchObject({
        status: "failed",
        error: { code: "NotConfigured" },
      });
      expect(await new WriteQueue({ now: () => 0 }).length()).toBe(0);
    });
  });

  describe("restart", () => {
    it("a new service instance applies a persisted entry exactly once", async () => {
      const b = await seeded();
      await new WriteQueue({ now: () => 0 }).push({
        type: "insertRow",
        fields: { company: "Acme", title: "Engineer" },
      });
      const svc = serviceFor(b);
      await svc.retry();
      await svc.retry();
      await serviceFor(b).retry();
      expect((await b.load()).rows.map((r) => r.company)).toEqual(["Acme"]);
      expect(await new WriteQueue({ now: () => 0 }).length()).toBe(0);
      expect((await stored())?.pendingWrites).toBe(0);
    });

    it("re-running an already applied insertRow fails with Duplicate and keeps one row", async () => {
      const b = await seeded();
      const op = {
        type: "insertRow",
        fields: { company: "Acme", title: "Engineer" },
      } as const;
      // The worker applied the entry but stopped before removing it.
      await b.insertRow(op.fields);
      await new WriteQueue({ now: () => 0 }).push(op);
      const svc = serviceFor(b);
      await svc.retry();
      expect(await new WriteQueue({ now: () => 0 }).length()).toBe(0);
      expect((await b.load()).rows).toHaveLength(1);
      expect(await svc.write(op)).toMatchObject({
        status: "failed",
        error: { code: "Duplicate" },
      });
      expect((await b.load()).rows).toHaveLength(1);
    });

    it("retry without a backend keeps persisted entries and stores NotConfigured", async () => {
      await new WriteQueue({ now: () => 0 }).push({
        type: "setStatusMode",
        mode: "history",
      });
      await serviceFor(null).retry();
      expect(await new WriteQueue({ now: () => 0 }).length()).toBe(1);
      expect(await stored()).toMatchObject({
        error: { code: "NotConfigured" },
        pendingWrites: 1,
      });
    });

    it("retry with an empty queue does not touch the snapshot", async () => {
      const b = await seeded();
      await serviceFor(b).retry();
      expect(await stored()).toBeUndefined();
    });
  });
});

describe("TrackerService create/open (Sheets)", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  function sheetsService(
    api: ReturnType<typeof createFakeSheetsApi>,
    now: () => number = () => 1000,
  ) {
    const client = new SheetsClient({
      token: async () => "tok",
      dropToken: async () => {},
      fetch: api.fetch,
    });
    return new TrackerService({
      backends: createBackendFactory({ client }),
      now,
    });
  }

  /** Title sent in the spreadsheets.create request body. */
  const createdTitle = (api: ReturnType<typeof createFakeSheetsApi>) => {
    const call = api.calls.find(
      (c) => c.method === "POST" && c.path === "spreadsheets",
    );
    expect(call).toBeDefined();
    return (must(call?.body) as { properties: { title: string } }).properties
      .title;
  };
  const storedConfig = async () =>
    (await fakeBrowser.storage.sync.get("sh:backend"))["sh:backend"];
  const queueLen = async () =>
    (
      ((await fakeBrowser.storage.local.get("sh:queue"))["sh:queue"] ??
        []) as unknown[]
    ).length;

  it("create stores sh:backend and returns an empty snapshot in the chosen mode", async () => {
    const api = createFakeSheetsApi({ main: [] });
    const service = sheetsService(api);
    const { snapshot: snap } = await service.create({
      type: "google-sheets",
      statusMode: "history",
      title: "My jobs",
    });
    const cfg = (await storedConfig()) as { sheetId: string };
    expect(cfg).toEqual({
      type: "google-sheets",
      sheetId: expect.any(String) as string,
      sheetName: "My jobs",
    });
    expect(snap.rows).toEqual([]);
    expect(snap.schema?.statusMode).toBe("history");
    expect(snap.source).toEqual({ id: cfg.sheetId, name: "My jobs" });
    expect(snap.backend).toBe("google-sheets");
    expect(snap.error).toBeUndefined();
    expect(await stored()).toEqual(snap);
  });

  it("create without a title names the sheet after the current month", async () => {
    const api = createFakeSheetsApi({ main: [] });
    const service = sheetsService(api, () => new Date(2026, 11, 16).getTime());
    await service.create({ type: "google-sheets", statusMode: "history" });
    expect(createdTitle(api)).toBe("Job tracker 2026-12");
  });

  /** Sheets service whose Drive PATCHes go to `drive` instead of the fake. */
  function serviceWithDrive(
    api: ReturnType<typeof createFakeSheetsApi>,
    drive: (url: string, init?: RequestInit) => Promise<Response>,
  ) {
    const client = new SheetsClient({
      token: async () => "tok",
      dropToken: async () => {},
      fetch: (input, init) =>
        String(input).startsWith("https://www.googleapis.com/drive/")
          ? drive(String(input), init)
          : api.fetch(input, init),
    });
    return new TrackerService({
      backends: createBackendFactory({ client }),
      now: () => 1000,
    });
  }

  it("create with folderId moves the file after storing the config", async () => {
    const api = createFakeSheetsApi({ main: [] });
    let configAtMove: unknown;
    const drive = vi.fn(async () => {
      configAtMove = await storedConfig();
      return new Response("{}", { status: 200 });
    });
    const res = await serviceWithDrive(api, drive).create({
      type: "google-sheets",
      statusMode: "single",
      folderId: "f1",
    });
    const id = must(res.snapshot.source).id;
    expect(res.folderMoveFailed).toBe(false);
    expect(drive).toHaveBeenCalledTimes(1);
    const [url, init] = must(drive.mock.calls[0]) as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      `https://www.googleapis.com/drive/v3/files/${id}?addParents=f1&removeParents=root&fields=id`,
    );
    expect(init.method).toBe("PATCH");
    expect(configAtMove).toMatchObject({ sheetId: id });
  });

  it("create without folderId makes no Drive request", async () => {
    const api = createFakeSheetsApi({ main: [] });
    const drive = vi.fn(async () => new Response("{}", { status: 200 }));
    const res = await serviceWithDrive(api, drive).create({
      type: "google-sheets",
      statusMode: "single",
    });
    expect(res.folderMoveFailed).toBe(false);
    expect(drive).not.toHaveBeenCalled();
  });

  it("create survives a failed folder move and flags it", async () => {
    const api = createFakeSheetsApi({ main: [] });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const drive = vi.fn(
      async () => new Response('{"error":{"message":"gone"}}', { status: 404 }),
    );
    const res = await serviceWithDrive(api, drive).create({
      type: "google-sheets",
      statusMode: "single",
      folderId: "f1",
    });
    expect(res.folderMoveFailed).toBe(true);
    expect(await storedConfig()).toMatchObject({
      sheetId: must(res.snapshot.source).id,
    });
    expect(res.snapshot.backend).toBe("google-sheets");
  });

  it("open on a sheet lacking Notes and the side tabs adds them and loads", async () => {
    const header = STANDARD_COLUMNS.filter((c) => c !== "Notes");
    const api = createFakeSheetsApi({
      main: [header, ["Acme", "Engineer", "", "", "Saved", "", "", ""]],
    });
    const service = sheetsService(api);
    const snap = await service.open({
      type: "google-sheets",
      fileId: api.spreadsheetId,
      name: "Existing",
    });
    expect(api.tables().main[0]).toContain("Notes");
    expect(snap.rows.map((r) => r.company)).toEqual(["Acme"]);
    expect(snap.source).toEqual({ id: api.spreadsheetId, name: "Existing" });
    expect(await storedConfig()).toEqual({
      type: "google-sheets",
      sheetId: api.spreadsheetId,
      sheetName: "Existing",
    });
  });

  it("open with a pending queue entry is PendingWrites and changes nothing", async () => {
    const api = createFakeSheetsApi({ main: [[...STANDARD_COLUMNS]] });
    const service = sheetsService(api);
    await new WriteQueue({ now: () => 1 }).push({
      type: "setStatusMode",
      mode: "single",
    });
    await expect(
      service.open({
        type: "google-sheets",
        fileId: api.spreadsheetId,
        name: "X",
      }),
    ).rejects.toMatchObject({ code: "PendingWrites" });
    expect(await storedConfig()).toBeUndefined();
    expect(await queueLen()).toBe(1);
  });

  it("create with a pending queue entry is PendingWrites", async () => {
    const api = createFakeSheetsApi({ main: [] });
    await new WriteQueue({ now: () => 1 }).push({
      type: "setStatusMode",
      mode: "single",
    });
    await expect(
      sheetsService(api).create({
        type: "google-sheets",
        statusMode: "single",
      }),
    ).rejects.toMatchObject({ code: "PendingWrites" });
    expect(api.calls).toHaveLength(0);
  });

  it("discardPending empties sh:queue and lets open succeed", async () => {
    const api = createFakeSheetsApi({ main: [[...STANDARD_COLUMNS]] });
    const service = sheetsService(api);
    await new WriteQueue({ now: () => 1 }).push({
      type: "setStatusMode",
      mode: "single",
    });
    const snap = await service.open({
      type: "google-sheets",
      fileId: api.spreadsheetId,
      name: "X",
      discardPending: true,
    });
    expect(await queueLen()).toBe(0);
    expect(snap.pendingWrites).toBe(0);
  });

  it("a failed open keeps the previous config and snapshot", async () => {
    const api = createFakeSheetsApi({ main: [[...STANDARD_COLUMNS]] });
    const service = sheetsService(api);
    await fakeBrowser.storage.sync.set({
      "sh:backend": { type: "google-sheets", sheetId: "old", sheetName: "Old" },
    });
    const before = { rows: [], marker: 1 };
    await fakeBrowser.storage.local.set({ "sh:snapshot": before });
    api.failNext(404);
    await expect(
      service.open({
        type: "google-sheets",
        fileId: api.spreadsheetId,
        name: "X",
      }),
    ).rejects.toMatchObject({ code: "NotFound" });
    expect(await storedConfig()).toEqual({
      type: "google-sheets",
      sheetId: "old",
      sheetName: "Old",
    });
    expect(await stored()).toEqual(before);
  });

  it("a failed create leaves the config and snapshot unchanged", async () => {
    const api = createFakeSheetsApi({ main: [] });
    const service = sheetsService(api);
    await fakeBrowser.storage.sync.set({
      "sh:backend": { type: "google-sheets", sheetId: "old", sheetName: "Old" },
    });
    const before = { rows: [], marker: 2 };
    await fakeBrowser.storage.local.set({ "sh:snapshot": before });
    api.failNext(500);
    await expect(
      service.create({ type: "google-sheets", statusMode: "single" }),
    ).rejects.toMatchObject({ code: "Offline" });
    expect(await storedConfig()).toEqual({
      type: "google-sheets",
      sheetId: "old",
      sheetName: "Old",
    });
    expect(await stored()).toEqual(before);
  });

  it("a failed open with discardPending keeps the pending writes", async () => {
    const api = createFakeSheetsApi({ main: [[...STANDARD_COLUMNS]] });
    const service = sheetsService(api);
    await new WriteQueue({ now: () => 1 }).push({
      type: "setStatusMode",
      mode: "single",
    });
    api.failNext(404);
    await expect(
      service.open({
        type: "google-sheets",
        fileId: api.spreadsheetId,
        name: "X",
        discardPending: true,
      }),
    ).rejects.toMatchObject({ code: "NotFound" });
    expect(await queueLen()).toBe(1);
  });

  it("a failed create with discardPending keeps the pending writes", async () => {
    const api = createFakeSheetsApi({ main: [] });
    const service = sheetsService(api);
    await new WriteQueue({ now: () => 1 }).push({
      type: "setStatusMode",
      mode: "single",
    });
    api.failNext(500);
    await expect(
      service.create({
        type: "google-sheets",
        statusMode: "single",
        discardPending: true,
      }),
    ).rejects.toMatchObject({ code: "Offline" });
    expect(await queueLen()).toBe(1);
  });

  it("discardPending refreshes the snapshot to zero pending writes", async () => {
    const service = sheetsService(createFakeSheetsApi({ main: [] }));
    await new WriteQueue({ now: () => 1 }).push({
      type: "setStatusMode",
      mode: "single",
    });
    await fakeBrowser.storage.local.set({
      "sh:snapshot": { rows: [], pendingWrites: 1 },
    });
    await service.discardPending();
    expect((await stored())?.pendingWrites).toBe(0);
  });

  describe("writes racing a tracker switch (M1)", () => {
    const insert = {
      type: "insertRow",
      fields: { company: "A", title: "B" },
    } as const;

    it("a write stamped for the old tracker fails, not lands in the new one", async () => {
      const b = await seeded();
      const insertSpy = vi.spyOn(b, "insertRow");
      const service = new TrackerService({
        backends: fixedFactory({
          backend: b,
          kind: "memory",
          source: { name: "N", id: "n" },
        }),
        now: () => 1,
      });
      await fakeBrowser.storage.sync.set({
        "sh:backend": { type: "google-sheets", sheetId: "old" },
      });
      // The write is stamped while "old" is configured...
      const q = new WriteQueue({ now: () => 1 });
      const entry = await q.push(insert, "google-sheets:old");
      // ...and the user switches before it drains.
      await fakeBrowser.storage.sync.set({
        "sh:backend": { type: "google-sheets", sheetId: "new" },
      });
      await service.retry();
      expect(insertSpy).not.toHaveBeenCalled();
      expect(await new WriteQueue({ now: () => 1 }).load()).toEqual([]);
      expect(entry.target).toBe("google-sheets:old");
    });

    it("write() stamps the entry with the current config key and still runs it", async () => {
      const b = await seeded();
      await fakeBrowser.storage.sync.set({
        "sh:backend": { type: "google-sheets", sheetId: "s1" },
      });
      const service = new TrackerService({
        backends: fixedFactory({
          backend: b,
          kind: "memory",
          source: { name: "N", id: "s1" },
        }),
        now: () => 1,
      });
      const hold = deferred();
      vi.spyOn(b, "load").mockImplementationOnce(async () => {
        await hold.promise;
        return { schema: {} as never, rows: [], unknownLabels: [] };
      });
      const loading = service.load();
      const p = service.write(insert);
      await vi.waitFor(async () =>
        expect(await new WriteQueue({ now: () => 1 }).load()).toHaveLength(1),
      );
      const [queued] = await new WriteQueue({ now: () => 1 }).load();
      expect(queued?.target).toBe("google-sheets:s1");
      hold.resolve();
      await loading;
      expect((await p).status).toBe("done");
    });

    it("a waiting write whose entry was discarded gets a clear failed outcome", async () => {
      const b = await seeded();
      const service = serviceFor(b);
      const hold = deferred();
      vi.spyOn(b, "load").mockImplementationOnce(async () => {
        await hold.promise;
        return { schema: {} as never, rows: [], unknownLabels: [] };
      });
      const loading = service.load();
      const p = service.write(insert);
      await vi.waitFor(async () =>
        expect(await new WriteQueue({ now: () => 1 }).load()).toHaveLength(1),
      );
      await new WriteQueue({ now: () => 1 }).clear();
      hold.resolve();
      await loading;
      const out = await p;
      expect(out.status).toBe("failed");
      if (out.status === "failed") {
        expect(out.error.code).toBe("Conflict");
        expect(out.error.message).toMatch(/discarded/i);
      }
    });
  });

  describe("addLabels formatting (HLD 6.1)", () => {
    it("calls ensureFormatting after a successful addLabels", async () => {
      const b = await seeded();
      const spy = vi.spyOn(b, "ensureFormatting");
      const out = await serviceFor(b).write({
        type: "addLabels",
        defs: [{ label: "Phone", category: "In progress" }],
      });
      expect(out.status).toBe("done");
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it("a formatting failure does not fail addLabels", async () => {
      const b = await seeded();
      vi.spyOn(b, "ensureFormatting").mockRejectedValue(
        new TrackerError("Unknown", "boom"),
      );
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const out = await serviceFor(b).write({
        type: "addLabels",
        defs: [{ label: "Phone", category: "In progress" }],
      });
      expect(out.status).toBe("done");
      expect(await queueLen()).toBe(0);
    });

    it("is not called when addLabels fails", async () => {
      const b = await seeded();
      vi.spyOn(b, "addLabels").mockRejectedValue(new TrackerError("Unknown"));
      const spy = vi.spyOn(b, "ensureFormatting");
      await serviceFor(b).write({ type: "addLabels", defs: [] });
      expect(spy).not.toHaveBeenCalled();
    });
  });
});

/** A factory whose handle disappears once invalidate() runs (as after disconnect). */
function switchable(b: TrackerBackend) {
  let on = true;
  const factory = fixedFactory(null);
  factory.current = async () =>
    on
      ? { backend: b, kind: "memory", source: { id: "m1", name: "Mem" } }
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
      return { schema: {} as never, rows: [], unknownLabels: [] };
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
      return { schema: {} as never, rows: [], unknownLabels: [] };
    });
    vi.spyOn(b, "insertRow").mockRejectedValueOnce(new TrackerError("Offline"));
    const svc = serviceFor(b, now);
    const loading = svc.load();
    const stuck = svc.write(insert("Stuck"));
    await vi.waitFor(async () => expect(await queueLen()).toBe(1));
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
    const snap = await svc.load();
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

  it("disconnect clears config, queue and snapshot", async () => {
    const b = await seeded();
    await b.insertRow({ company: "Acme", title: "T" });
    await fakeBrowser.storage.sync.set({
      "sh:backend": { type: "google-sheets", sheetId: "s1" },
    });
    const factory = fixedFactory({
      backend: b,
      kind: "memory",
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
