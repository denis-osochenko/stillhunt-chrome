import { PRODUCT_NAME } from "@/config";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { SheetsClient } from "@/backends/google-sheets/client";
import { MemoryBackend } from "@/backends/memory";
import { createFakeSheetsApi } from "@@/test/fakes/sheets/api";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { readAccess, writeAccess } from "./access";
import { googleSheetsProvider } from "@/backends/google-sheets/provider";
import { createBackendFactory } from "./backend-factory";
import { WriteQueue } from "./queue";
import { TrackerService } from "./tracker-service";

const TARGET = "google-sheets:m1";
const insert = (company: string) =>
  ({
    type: "insertRow",
    fields: { company, title: "Eng" },
  }) as const;

async function seeded(): Promise<MemoryBackend> {
  const b = new MemoryBackend(undefined, { today: () => "2026-11-19" });
  await b.ensureSchema();
  return b;
}

async function memService(
  canEdit: boolean | (() => Promise<boolean>),
  b?: MemoryBackend,
) {
  const backend = b ?? (await seeded());
  await fakeBrowser.storage.sync.set({
    "sh:backend": { type: "google-sheets", sheetId: "m1", sheetName: "Mem" },
  });
  const backends = fixedFactory(
    {
      backend,
      kind: "google-sheets",
      config: { type: "google-sheets", id: "m1" },
      source: { name: "Mem", id: "m1" },
    },
    { canEdit },
  );
  const service = new TrackerService({ backends, now: () => 1000 });
  return { backend, service, backends };
}

describe("TrackerService access (add-page HLD §4)", () => {
  beforeEach(() => fakeBrowser.reset());

  describe("writes", () => {
    it("a Forbidden write with canEdit false fails ReadOnly and flips to read-only", async () => {
      const { backend, service } = await memService(false);
      backend.failNext("Forbidden");
      const out = await service.write(insert("Acme"));
      expect(out).toMatchObject({
        status: "failed",
        error: { code: "ReadOnly" },
      });
      expect(await readAccess(TARGET)).toBe("read-only");
      expect((await service.load()).readOnly).toBe(true);
      expect(await new WriteQueue({ now: () => 1 }).length()).toBe(0);
    });

    it("the next write is refused without touching the backend", async () => {
      const { backend, service } = await memService(true);
      await writeAccess(TARGET, "read-only", 1);
      const spy = vi.spyOn(backend, "insertRow");
      const out = await service.write(insert("Acme"));
      expect(out).toEqual({
        status: "failed",
        error: { code: "ReadOnly", message: "This spreadsheet is view-only." },
      });
      expect(spy).not.toHaveBeenCalled();
      expect(await new WriteQueue({ now: () => 1 }).length()).toBe(0);
    });

    it("a change of the details is refused the same way", async () => {
      const { backend, service } = await memService(true);
      await writeAccess(TARGET, "read-only", 1);
      const spy = vi.spyOn(backend, "changeDetails");
      const out = await service.write({
        type: "changeDetails",
        change: { kind: "remove", name: "Phone" },
      });
      expect(out).toMatchObject({ error: { code: "ReadOnly" } });
      expect(spy).not.toHaveBeenCalled();
    });

    it("a Forbidden with canEdit true keeps its error and the access", async () => {
      const { backend, service } = await memService(true);
      backend.failNext("Forbidden");
      const out = await service.write(insert("Acme"));
      expect(out).toMatchObject({
        status: "failed",
        error: { code: "Forbidden" },
      });
      expect(await readAccess(TARGET)).toBe("edit");
    });

    it("a failing canEdit keeps the original error and the access", async () => {
      const { backend, service } = await memService(async () => {
        throw new Error("offline");
      });
      vi.spyOn(console, "warn").mockImplementation(() => {});
      backend.failNext("Forbidden");
      const out = await service.write(insert("Acme"));
      expect(out).toMatchObject({ error: { code: "Forbidden" } });
      expect(await readAccess(TARGET)).toBe("edit");
    });

    it("queued entries behind the refused one fail ReadOnly and are never retried", async () => {
      const { backend, service } = await memService(false);
      const q = new WriteQueue({ now: () => 1 });
      await q.push(insert("Old1"), TARGET);
      await q.push(insert("Old2"), TARGET);
      const spy = vi.spyOn(backend, "insertRow");
      backend.failNext("Forbidden");
      const out = await service.write(insert("Acme"));
      expect(out).toMatchObject({ error: { code: "ReadOnly" } });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(await q.length()).toBe(0);
    });

    it("an entry reached while read-only fails ReadOnly without a backend call", async () => {
      const { backend, service } = await memService(true);
      await new WriteQueue({ now: () => 1 }).push(insert("Old"), TARGET);
      await writeAccess(TARGET, "read-only", 1);
      const spy = vi.spyOn(backend, "insertRow");
      await service.retry();
      expect(spy).not.toHaveBeenCalled();
      expect(await new WriteQueue({ now: () => 1 }).length()).toBe(0);
    });
  });

  describe("snapshots", () => {
    it("the stale-path snapshot keeps readOnly from the access record", async () => {
      const { backend, service } = await memService(true);
      await writeAccess(TARGET, "read-only", 1);
      expect((await service.load()).readOnly).toBe(true);
      backend.failNext("Offline");
      const stale = await service.load();
      expect(stale.stale).toBe(true);
      expect(stale.readOnly).toBe(true);
    });

    it("a load whose cosmetic passes were refused checks canEdit and flips", async () => {
      const { backend, service } = await memService(false);
      const load = backend.load.bind(backend);
      backend.load = async () => ({ ...(await load()), writeRefused: true });
      const snap = await service.load();
      expect(snap.readOnly).toBe(true);
      expect(await readAccess(TARGET)).toBe("read-only");
    });

    it("a flip on load fails the queued entries right away", async () => {
      const { backend, service } = await memService(false);
      await new WriteQueue({ now: () => 1 }).push(insert("Old"), TARGET);
      const load = backend.load.bind(backend);
      backend.load = async () => ({ ...(await load()), writeRefused: true });
      const snap = await service.load();
      expect(snap.readOnly).toBe(true);
      expect(snap.pendingWrites).toBe(0);
      expect(await new WriteQueue({ now: () => 1 }).length()).toBe(0);
      // Nobody waits for it: the board hears about it through sh:failed.
      const failed = (await fakeBrowser.storage.local.get("sh:failed"))[
        "sh:failed"
      ] as { type: string; error: { code: string } }[];
      expect(failed).toMatchObject([
        { type: "insertRow", error: { code: "ReadOnly" } },
      ]);
    });

    it("canEdit runs once per refusal, not on every later load", async () => {
      const canEdit = vi.fn(async () => true);
      const { backend, service } = await memService(canEdit);
      const load = backend.load.bind(backend);
      let refuse = true;
      backend.load = async () => ({
        ...(await load()),
        ...(refuse ? { writeRefused: true as const } : {}),
      });
      await service.load();
      refuse = false;
      await service.load();
      await service.load();
      expect(canEdit).toHaveBeenCalledTimes(1);
    });

    it("write on a read-only tracker keeps the read-only handle cached", async () => {
      const { service, backends } = await memService(true);
      await writeAccess(TARGET, "read-only", 1);
      const spy = vi.spyOn(backends, "current");
      await service.write(insert("A"));
      expect(spy).toHaveBeenCalledWith({ readOnly: true });
    });

    it("writeRefused with canEdit true leaves the access", async () => {
      const { backend, service } = await memService(true);
      const load = backend.load.bind(backend);
      backend.load = async () => ({ ...(await load()), writeRefused: true });
      expect((await service.load()).readOnly).toBe(false);
      expect(await readAccess(TARGET)).toBe("edit");
    });
  });

  describe("connect and reconnect (Sheets fake)", () => {
    function sheets(api: ReturnType<typeof createFakeSheetsApi>) {
      const client = new SheetsClient({
        token: async () => "tok",
        dropToken: async () => {},
        fetch: api.fetch,
      });
      return new TrackerService({
        backends: createBackendFactory({
          providers: [googleSheetsProvider(client)],
        }),
        now: () => 1000,
      });
    }
    const jobs = () =>
      createFakeSheetsApi({
        main: [
          [...STANDARD_COLUMNS],
          ["Acme", "Eng", "", "", "Saved", "", "", ""],
        ],
      });
    const open = (service: TrackerService, id: string) =>
      service.open({ type: "google-sheets", fileId: id, name: "Mine" });
    const writes = (api: ReturnType<typeof createFakeSheetsApi>) =>
      api.calls.filter((c) => c.method !== "GET");

    it("open on an editable file stores edit", async () => {
      const api = jobs();
      const snap = await open(sheets(api), api.spreadsheetId);
      expect(snap.readOnly).toBe(false);
      expect(await readAccess(`google-sheets:${api.spreadsheetId}`)).toBe(
        "edit",
      );
    });

    it("open on a view-only tracker writes nothing and loads read-only", async () => {
      const api = jobs();
      api.setCanEdit(api.spreadsheetId, false);
      const snap = await open(sheets(api), api.spreadsheetId);
      expect(snap.readOnly).toBe(true);
      expect(snap.rows.map((r) => r.company)).toEqual(["Acme"]);
      expect(writes(api)).toEqual([]);
      expect(await readAccess(`google-sheets:${api.spreadsheetId}`)).toBe(
        "read-only",
      );
    });

    it("open on a view-only non-tracker is ReadOnly and stores nothing", async () => {
      const api = createFakeSheetsApi({
        main: [
          ["A", "B"],
          ["1", "2"],
        ],
      });
      api.setCanEdit(api.spreadsheetId, false);
      await expect(open(sheets(api), api.spreadsheetId)).rejects.toMatchObject({
        code: "ReadOnly",
        message: `“Mine” is view-only and has no Company and Title columns, so ${PRODUCT_NAME} can't use it. Ask the owner for edit access, or pick another spreadsheet.`,
      });
      expect(
        (await fakeBrowser.storage.sync.get("sh:backend"))["sh:backend"],
      ).toBeUndefined();
      expect(
        (await fakeBrowser.storage.local.get("sh:access"))["sh:access"],
      ).toBeUndefined();
      expect(writes(api)).toEqual([]);
    });

    it("create stores edit and disconnect clears the record", async () => {
      const api = createFakeSheetsApi({ main: [] });
      const service = sheets(api);
      const { snapshot } = await service.create({
        type: "google-sheets",
        statusMode: "single",
      });
      const target = `google-sheets:${snapshot.source?.id}`;
      await writeAccess(target, "read-only", 1);
      await service.create({ type: "google-sheets", statusMode: "single" });
      const stored = (await fakeBrowser.storage.local.get("sh:access"))[
        "sh:access"
      ] as { access: string };
      expect(stored.access).toBe("edit");
      await service.disconnect();
      expect(
        (await fakeBrowser.storage.local.get("sh:access"))["sh:access"],
      ).toBeUndefined();
    });

    it("reconnect flips read-only to edit and formats", async () => {
      const api = jobs();
      api.setCanEdit(api.spreadsheetId, false);
      const service = sheets(api);
      await open(service, api.spreadsheetId);
      api.setCanEdit(api.spreadsheetId, true);
      const snap = await service.reconnect();
      expect(snap.readOnly).toBe(false);
      expect(await readAccess(`google-sheets:${api.spreadsheetId}`)).toBe(
        "edit",
      );
      expect(writes(api).length).toBeGreaterThan(0);
    });

    it("reconnect that is still read-only stays read-only and writes nothing", async () => {
      const api = jobs();
      api.setCanEdit(api.spreadsheetId, false);
      const service = sheets(api);
      await open(service, api.spreadsheetId);
      const snap = await service.reconnect();
      expect(snap.readOnly).toBe(true);
      expect(writes(api)).toEqual([]);
    });

    it("reconnect edit to read-only when the file lost write access", async () => {
      const api = jobs();
      const service = sheets(api);
      await open(service, api.spreadsheetId);
      api.setCanEdit(api.spreadsheetId, false);
      expect((await service.reconnect()).readOnly).toBe(true);
    });

    it("a failing canEdit leaves the access unchanged and rethrows", async () => {
      const api = jobs();
      api.setCanEdit(api.spreadsheetId, false);
      const service = sheets(api);
      await open(service, api.spreadsheetId);
      api.failOn(`drive/v3/files/${api.spreadsheetId}`, 404);
      await expect(service.reconnect()).rejects.toBeDefined();
      expect(await readAccess(`google-sheets:${api.spreadsheetId}`)).toBe(
        "read-only",
      );
    });

    it("reconnect with no tracker is NotConfigured", async () => {
      const service = new TrackerService({
        backends: fixedFactory(null),
        now: () => 1,
      });
      await expect(service.reconnect()).rejects.toMatchObject({
        code: "NotConfigured",
      });
    });
  });
});
