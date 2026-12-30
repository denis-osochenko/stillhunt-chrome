import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError } from "@/errors";
import { SheetsClient } from "@/backends/google-sheets/client";
import { createFakeSheetsApi } from "@@/test/fakes/sheets/api";
import { must } from "@@/test/helpers/must";
import { until } from "@@/test/helpers/until";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { googleSheetsProvider } from "@/backends/google-sheets/provider";
import { createBackendFactory } from "./backend-factory";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { WriteQueue } from "./queue/queue";
import { TrackerService } from "./tracker-service";
import {
  deferred,
  seeded,
  serviceFor,
  stored,
} from "@@/test/helpers/tracker-service";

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
      backends: createBackendFactory({
        providers: [googleSheetsProvider(client)],
      }),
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
      backends: createBackendFactory({
        providers: [googleSheetsProvider(client)],
      }),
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
          kind: "google-sheets",
          config: { type: "google-sheets", id: "m1" },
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
          kind: "google-sheets",
          config: { type: "google-sheets", id: "s1" },
          source: { name: "N", id: "s1" },
        }),
        now: () => 1,
      });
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
      const loading = service.load();
      const p = service.write(insert);
      await until(async () =>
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
        return {
          schema: {} as never,
          rows: [],
          unknownLabels: [],
          details: [],
        };
      });
      const loading = service.load();
      const p = service.write(insert);
      await until(async () =>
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
