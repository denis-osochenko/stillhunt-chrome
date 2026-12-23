import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { installFakeIndexedDb } from "@@/test/fakes/fake-indexeddb";
import {
  decodeDoc,
  encodeDoc,
  fakeCodec,
  fakeFileHandle,
  type FakeFileHandle,
} from "@@/test/fakes/excel-file";
import { excelProvider } from "@/backends/excel/provider";
import { ensureAccess } from "@/backends/excel/file";
import { SheetsClient } from "@/backends/google-sheets/client";
import { googleSheetsProvider } from "@/backends/google-sheets/provider";
import { deleteHandle, loadHandle, saveHandle } from "@/platform/file-handles";
import { STORAGE_KEYS } from "@/platform/storage";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { readBackendConfig } from "./backend-config";
import { readSnapshot } from "./contract/snapshot";
import { createBackendFactory } from "./backend-factory";
import { TrackerService } from "./tracker-service";
import { must } from "@@/test/helpers/must";

/** A row laid out by header name, in the standard column order. */
const rowOf = (values: Record<string, string>): string[] =>
  STANDARD_COLUMNS.map((c) => values[c] ?? "");

const ACME = rowOf({
  Company: "Acme",
  Title: "Eng",
  Status: "Applied",
  "Added on": "2026-03-01",
  "Updated on": "2026-03-01",
});

const TRACKER = encodeDoc({
  tables: {
    main: [[...STANDARD_COLUMNS], ACME],
    statuses: [
      ["Label", "Category"],
      ["Applied", "In progress"],
    ],
    settings: [
      ["Key", "Value"],
      ["Status mode", "Single"],
    ],
    categories: [
      ["Name", "Colour", "Meaning"],
      ["In progress", "", ""],
    ],
  },
  rules: [],
});

/**
 * The service as the worker wires it: the real handle store over a fake
 * IndexedDB, the real chrome storage fake, and a Google client that fails
 * the test if anything calls it (excel PRD §1, M14).
 */
function makeService() {
  const token = vi.fn(async () => "token");
  const fetch = vi.fn(async () => {
    throw new Error("Google was called");
  });
  const google = new SheetsClient({
    token,
    dropToken: async () => {},
    fetch: fetch as unknown as typeof globalThis.fetch,
  });
  const backends = createBackendFactory({
    providers: [
      googleSheetsProvider(google),
      excelProvider({
        handles: { load: loadHandle, delete: deleteHandle },
        codec: fakeCodec(),
      }),
    ],
  });
  return {
    service: new TrackerService({ backends, now: () => 1000 }),
    google: { token, fetch },
  };
}

const jobs = (snap: { rows: { company: string }[] }) =>
  snap.rows.map((r) => r.company);

describe("an Excel tracker in the service", () => {
  let restore: () => void;

  beforeEach(() => {
    fakeBrowser.reset();
    restore = installFakeIndexedDb().restore;
  });
  afterEach(() => {
    restore();
    vi.restoreAllMocks();
  });

  /** Connects a saved file under the handle id `t1`. */
  async function connect(
    bytes = TRACKER,
    name = "Jobs.xlsx",
  ): Promise<{
    service: TrackerService;
    google: ReturnType<typeof makeService>["google"];
    handle: FakeFileHandle;
  }> {
    const { service, google } = makeService();
    const handle = fakeFileHandle({ name, bytes });
    await saveHandle("t1", handle);
    await service.open({ type: "excel", fileId: "t1", name });
    return { service, google, handle };
  }

  it("connects an existing file and stores it as the tracker (M4)", async () => {
    const { service } = await connect();
    const snap = await service.load();
    expect(snap).toMatchObject({
      backend: "excel",
      source: { id: "t1", name: "Jobs.xlsx" },
      readOnly: false,
      stale: false,
    });
    expect(jobs(snap)).toEqual(["Acme"]);
    expect(await readBackendConfig()).toEqual({
      type: "excel",
      id: "t1",
      name: "Jobs.xlsx",
    });
  });

  it("refuses to connect a file Chrome will not let the extension change, and stores nothing", async () => {
    const { service } = makeService();
    await saveHandle(
      "t1",
      fakeFileHandle({ bytes: TRACKER, permission: "prompt" }),
    );
    await expect(
      service.open({ type: "excel", fileId: "t1", name: "Jobs.xlsx" }),
    ).rejects.toMatchObject({ code: "FileAccess" });
    expect(await readBackendConfig()).toBeNull();
  });

  it("a file that is not there cannot be connected (FileMissing)", async () => {
    const { service } = makeService();
    await expect(
      service.open({ type: "excel", fileId: "gone", name: "x.xlsx" }),
    ).rejects.toMatchObject({ code: "FileMissing" });
    expect(await readBackendConfig()).toBeNull();
  });

  it("a save is written to the file at once, with nothing queued (M6)", async () => {
    const { service, handle } = await connect();
    const outcome = await service.write({
      type: "insertRow",
      fields: { company: "Initech", title: "QA" },
    });
    expect(outcome).toMatchObject({ status: "done" });
    expect(decodeDoc(handle.bytes).tables.main.map((r) => r[0])).toEqual([
      "Company",
      "Acme",
      "Initech",
    ]);
    const snap = await service.load();
    expect(jobs(snap).sort()).toEqual(["Acme", "Initech"]);
    expect(snap).toMatchObject({ pendingWrites: 0, pending: [], failed: [] });
    expect(await fakeBrowser.storage.local.get(STORAGE_KEYS.queue)).toEqual({});
  });

  it("a refused change is reported with the current values and the file is untouched (M6, M12)", async () => {
    const { service, handle } = await connect();
    const snap = await service.load();
    const before = handle.bytes;
    const outcome = await service.write({
      type: "setStatus",
      ref: must(snap.rows[0], "the row").ref,
      label: "Offer",
      expected: ["Saved"],
    });
    expect(outcome).toMatchObject({
      status: "failed",
      error: { code: "Conflict", current: { Status: "Applied" } },
    });
    expect(handle.bytes).toEqual(before);
  });

  it("changes another program made are kept by the next save (M9)", async () => {
    const { service, handle } = await connect();
    await service.load();
    handle.replace(
      encodeDoc({
        tables: {
          main: [
            [...STANDARD_COLUMNS],
            ACME,
            rowOf({ Company: "Hooli", Title: "PM", Status: "Saved" }),
          ],
          statuses: decodeDoc(TRACKER).tables.statuses,
          settings: decodeDoc(TRACKER).tables.settings,
          categories: decodeDoc(TRACKER).tables.categories,
        },
        rules: [],
      }),
    );
    expect(jobs(await service.load()).sort()).toEqual(["Acme", "Hooli"]);
    await service.write({
      type: "insertRow",
      fields: { company: "Initech", title: "QA" },
    });
    expect(jobs(await service.load()).sort()).toEqual([
      "Acme",
      "Hooli",
      "Initech",
    ]);
  });

  it("several changes made quickly are all saved, in order (M10)", async () => {
    const { service } = await connect();
    const outcomes = await Promise.all(
      ["A", "B", "C"].map((company) =>
        service.write({ type: "insertRow", fields: { company, title: "t" } }),
      ),
    );
    expect(outcomes.map((o) => o.status)).toEqual(["done", "done", "done"]);
    expect(jobs(await service.load()).sort()).toEqual(["A", "Acme", "B", "C"]);
  });

  it("a save into a locked file fails with FileInUse and the file is read-only until a read succeeds (M12)", async () => {
    const { service, handle } = await connect();
    await service.load();
    handle.fault = { createWritable: "NoModificationAllowedError" };
    const outcome = await service.write({
      type: "insertRow",
      fields: { company: "Initech", title: "QA" },
    });
    expect(outcome).toMatchObject({
      status: "failed",
      error: { code: "FileInUse", message: "another program is using it" },
    });
    // the stored copy is read-only with the reason, right after the failed save
    expect(await readSnapshot()).toMatchObject({
      readOnly: true,
      error: { code: "FileInUse" },
    });
    // the file cannot be changed until a later read succeeds: this one does
    handle.fault = {};
    const again = await service.load();
    expect(again).toMatchObject({ readOnly: false });
    expect(again.error).toBeUndefined();
    expect(jobs(again)).toEqual(["Acme"]);
  });

  it("a missing file keeps the last good copy, read-only, with the reason (M12)", async () => {
    const { service, handle } = await connect();
    await service.load();
    handle.fault = { getFile: "NotFoundError" };
    const snap = await service.load();
    expect(snap).toMatchObject({
      stale: true,
      readOnly: true,
      error: {
        code: "FileMissing",
        message: "it was moved, renamed or deleted",
      },
    });
    expect(jobs(snap)).toEqual(["Acme"]);
    handle.fault = {};
    expect(await service.load()).toMatchObject({
      stale: false,
      readOnly: false,
    });
  });

  it("access withdrawn: the last good copy is read-only, and one click (ensureAccess) brings editing back (M11)", async () => {
    const { service, handle } = await connect();
    await service.load();
    handle.permission = "prompt";
    const stale = await service.load();
    expect(stale).toMatchObject({
      stale: true,
      readOnly: true,
      error: { code: "FileAccess" },
    });
    expect(jobs(stale)).toEqual(["Acme"]);
    // the worker never asks for access: the permission is still not granted
    expect(handle.permission).toBe("prompt");
    // the page asks inside the click
    await ensureAccess(handle);
    const back = await service.load();
    expect(back).toMatchObject({ stale: false, readOnly: false });
    expect(back.error).toBeUndefined();
  });

  it("a save with access withdrawn fails with FileAccess and writes nothing (M11)", async () => {
    const { service, handle } = await connect();
    handle.permission = "prompt";
    const outcome = await service.write({
      type: "insertRow",
      fields: { company: "Initech", title: "QA" },
    });
    expect(outcome).toMatchObject({
      status: "failed",
      error: { code: "FileAccess" },
    });
    expect(handle.permission).toBe("prompt");
    handle.permission = "granted";
    expect(jobs(await service.load())).toEqual(["Acme"]);
  });

  it("a tracker is still there after a restart: a new service over the same storage reads it (M13)", async () => {
    await connect();
    const restarted = makeService().service;
    expect(jobs(await restarted.load())).toEqual(["Acme"]);
  });

  it("no request goes to Google while an Excel tracker is used (M14)", async () => {
    const { service, google } = await connect();
    await service.load();
    await service.load({ maxAgeMs: 30_000 });
    await service.write({
      type: "insertRow",
      fields: { company: "A", title: "t" },
    });
    await service.reconnect();
    await service.disconnect();
    await saveHandle("t2", fakeFileHandle({ name: "New.xlsx" }));
    await service.createExcel({
      fileId: "t2",
      name: "New.xlsx",
      statusMode: "single",
    });
    expect(google.token).not.toHaveBeenCalled();
    expect(google.fetch).not.toHaveBeenCalled();
  });

  it("creates a new tracker in the file the user saved, and connects it (M1, M2)", async () => {
    const { service } = makeService();
    const blank = fakeFileHandle({ name: "Job tracker 2026-12.xlsx" });
    await saveHandle("new1", blank);
    const snap = await service.createExcel({
      fileId: "new1",
      name: "Job tracker 2026-12.xlsx",
      statusMode: "history",
    });
    expect(snap).toMatchObject({
      backend: "excel",
      source: { id: "new1", name: "Job tracker 2026-12.xlsx" },
      rows: [],
      readOnly: false,
    });
    const doc = decodeDoc(blank.bytes);
    expect(doc.tables.main[0]).toEqual([...STANDARD_COLUMNS]);
    expect(doc.tables.settings.some((r) => r[1] === "History")).toBe(true);
    expect(await readBackendConfig()).toEqual({
      type: "excel",
      id: "new1",
      name: "Job tracker 2026-12.xlsx",
    });
  });

  it("a create the file refuses stores nothing", async () => {
    const { service } = makeService();
    const blank = fakeFileHandle({ name: "x.xlsx" });
    blank.fault = { createWritable: "NoModificationAllowedError" };
    await saveHandle("new1", blank);
    await expect(
      service.createExcel({
        fileId: "new1",
        name: "x.xlsx",
        statusMode: "single",
      }),
    ).rejects.toMatchObject({ code: "FileInUse" });
    expect(await readBackendConfig()).toBeNull();
  });

  it("disconnect forgets the file and its handle; the file is not changed (excel PRD §6)", async () => {
    const { service, handle } = await connect();
    const before = handle.bytes;
    const snap = await service.disconnect();
    expect(snap).toMatchObject({ backend: null, source: null });
    expect(await readBackendConfig()).toBeNull();
    expect(await loadHandle("t1")).toBeNull();
    expect(handle.bytes).toEqual(before);
  });

  it("reconnect reads the file again", async () => {
    const { service } = await connect();
    expect(jobs(await service.reconnect())).toEqual(["Acme"]);
  });
});
