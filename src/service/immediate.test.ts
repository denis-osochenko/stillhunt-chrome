/** excel LLD §12.4: the service over the real Excel provider and factory. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { FakeFileHandle } from "@@/test/fakes/excel/handle";
import { FakeHandles } from "@@/test/fakes/excel/handles";
import { must } from "@@/test/helpers/must";
import { stored } from "@@/test/helpers/tracker-service";
import { excelProvider } from "@/backends/excel/provider";
import { MemoryBackend } from "@/backends/memory";
import type { BackendProvider, TrackerBackend } from "@/backends/types";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { createBackendFactory } from "./backend-factory";
import { readBackendConfig } from "./backend-config";
import { SWITCHED } from "./contract/outcomes";
import { failedStore } from "./published";
import { TrackerService } from "./tracker-service";

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

/** A Google Sheets provider over memory, whose writes can be made to fail. */
async function sheetsProvider() {
  const backend = new MemoryBackend(undefined, { today: () => "2026-11-19" });
  await backend.ensureSchema();
  const state = { offline: false };
  const flaky: TrackerBackend = Object.assign(
    Object.create(backend) as TrackerBackend,
    {
      insertRow: async (...args: Parameters<TrackerBackend["insertRow"]>) => {
        if (state.offline) throw new TrackerError("Offline");
        return backend.insertRow(...args);
      },
    },
  );
  const build = vi.fn(() => flaky);
  const provider: BackendProvider = {
    type: "google-sheets",
    build,
    create: async () => ({ type: "google-sheets", id: "sheet-1" }),
    inspect: () => Promise.reject(new TrackerError("NotConfigured")),
  };
  return { provider, build, state };
}

async function setup() {
  const handles = new FakeHandles();
  const file = new FakeFileHandle("Jobs.xlsx");
  await handles.put(ID, file.asHandle());
  const sheets = await sheetsProvider();
  const excel = excelProvider({ handles, today: () => "2026-11-19" });
  const signOut = vi.fn(async () => {});
  const service = new TrackerService({
    backends: createBackendFactory({ providers: [sheets.provider, excel] }),
    now: () => 1000,
    signOut,
  });
  /** As the set-up page does: the handle is stored just before the call. */
  const createExcel = async (fileId = ID) => {
    const picked = fileId === ID ? file : undefined;
    if (picked) await handles.put(fileId, picked.asHandle());
    return service.create({ type: "excel", statusMode: "single", fileId });
  };
  const companies = async () =>
    (await service.load()).rows.map((r) => r.company);
  return { service, handles, file, sheets, signOut, createExcel, companies };
}

const job = (company: string) => ({
  type: "insertRow" as const,
  fields: { company, title: "Engineer", status: "Saved" },
});

const queueLength = async (): Promise<number> =>
  (
    (await fakeBrowser.storage.local.get("sh:queue"))["sh:queue"] as
      unknown[] | undefined
  )?.length ?? 0;

let openContexts: unknown[] = [];

beforeEach(() => {
  fakeBrowser.reset();
  openContexts = [{}];
  (fakeBrowser.runtime as unknown as { getContexts: unknown }).getContexts = vi
    .fn()
    .mockImplementation(async () => openContexts);
});

describe("an immediate tracker's writes", () => {
  it("save in call order without touching the queue", async () => {
    const { service, createExcel, file, sheets } = await setup();
    await createExcel();
    const names = Array.from({ length: 10 }, (_, i) => `Company ${i}`);
    const saves = file.saves;
    const outcomes = await Promise.all(names.map((n) => service.write(job(n))));
    expect(outcomes.map((o) => o.status)).toEqual(names.map(() => "done"));
    expect(file.saves).toBe(saves + 10);
    expect(await queueLength()).toBe(0);
    // The newest of equal rows sorts first.
    const rows = must(await stored()).rows.map((r) => r.company);
    expect(rows).toEqual([...names].reverse());
    expect(sheets.build).not.toHaveBeenCalled();
  });

  it("publish a file failure over the last copy without reading again", async () => {
    const { service, createExcel, file } = await setup();
    await createExcel();
    await service.write(job("Acme"));
    const stamp = must(await stored()).fileStamp;
    const read = vi.spyOn(file, "getFile");
    file.fail("createWritable", "NoModificationAllowedError");
    const outcome = await service.write(job("Globex"));
    expect(outcome).toMatchObject({
      status: "failed",
      error: { code: "FileProblem" },
    });
    // The probe, the write's own read, and nothing after the failure.
    expect(read).toHaveBeenCalledTimes(2);
    const snapshot = must(await stored());
    expect(snapshot).toMatchObject({
      stale: true,
      fileStamp: stamp,
      error: { code: "FileProblem" },
      pendingWrites: 0,
      loadedAt: 1000,
    });
    expect(snapshot.rows.map((r) => r.company)).toEqual(["Acme"]);
    expect(await queueLength()).toBe(0);
    expect(await failedStore.read()).toEqual([]);
  });

  it("reload after a refusal that is not the file's", async () => {
    const { service, createExcel } = await setup();
    await createExcel();
    await service.write(job("Acme"));
    const outcome = await service.write(job("Acme"));
    expect(outcome).toMatchObject({
      status: "failed",
      error: { code: "Duplicate" },
    });
    expect(must(await stored())).toMatchObject({ stale: false });
    expect(must(await stored()).error).toBeUndefined();
  });

  it("record the failure once the calling page is gone", async () => {
    const { service, createExcel, file } = await setup();
    await createExcel();
    file.permission = "prompt";
    await service.write(job("Acme"), "open-doc");
    expect(await failedStore.read()).toEqual([]);
    openContexts = [];
    await service.write(job("Globex"), "closed-doc");
    expect(await failedStore.read()).toMatchObject([
      { type: "insertRow", company: "Globex", error: { code: "FileAccess" } },
    ]);
    expect(must(await stored()).failed).toHaveLength(1);
  });

  it("are refused when the tracker was switched meanwhile", async () => {
    const { service, createExcel, file, handles } = await setup();
    await createExcel();
    const other = new FakeFileHandle("Other.xlsx");
    await handles.put(OTHER, other.asHandle());
    const before = file.bytes;
    const switching = createExcel(OTHER);
    const outcome = await service.write(job("Acme"));
    await switching;
    expect(outcome).toEqual({ status: "failed", error: SWITCHED });
    expect(must(await readBackendConfig()).id).toBe(OTHER);
    expect(file.bytes).toBe(before);
    expect(other.saves).toBe(1);
  });
});

describe("an immediate tracker's loads", () => {
  it("never serve tracker.load a copy, but keep page.load's", async () => {
    const { service, createExcel, file } = await setup();
    await createExcel();
    const read = vi.spyOn(file, "getFile");
    await service.load({ maxAgeMs: 30_000 });
    expect(read).not.toHaveBeenCalled();
    await service.load({ maxAgeMs: 30_000, live: true });
    expect(read).toHaveBeenCalled();
  });

  it("say a file without Company and Title is a file problem", async () => {
    const { service, createExcel, file } = await setup();
    await createExcel();
    const bytes = await (
      await import("@@/test/fakes/excel/tracker")
    ).trackerBytes({ main: [["Name"], ["Ann"]] });
    file.edit(bytes);
    const snapshot = await service.load();
    expect(snapshot.error).toEqual({
      code: "FileProblem",
      message:
        "Can't use “Jobs.xlsx”: it has no “Company” and “Title” columns.",
    });
    expect(snapshot.fileStamp).toBeDefined();
  });

  it("check reads the file again only when it changed", async () => {
    const { service, createExcel, file, companies } = await setup();
    await createExcel();
    await companies();
    const published = vi.spyOn(file, "getFile");
    const load = async () => {
      published.mockClear();
      await service.check();
      // One call is the probe; a load makes two more.
      return published.mock.calls.length > 1;
    };
    expect(await load()).toBe(false);
    file.edit(file.bytes);
    expect(await load()).toBe(true);
    expect(await load()).toBe(false);
    file.permission = "prompt";
    await service.check();
    expect(must(await stored()).error?.code).toBe("FileAccess");
    expect(must(await stored()).fileStamp).toBe("no-access");
    await service.check();
    expect(must(await stored()).error?.code).toBe("FileAccess");
    file.permission = "granted";
    expect(await load()).toBe(true);
    expect(must(await stored()).error).toBeUndefined();
    file.edit(new Uint8Array([1, 2, 3]));
    expect(await load()).toBe(true);
    expect(must(await stored()).error?.code).toBe("FileProblem");
    expect(await load()).toBe(false);
  });

  it("share one waiting check", async () => {
    const { service, createExcel, file } = await setup();
    await createExcel();
    const probe = vi.spyOn(file, "queryPermission");
    await Promise.all([service.check(), service.check(), service.check()]);
    expect(probe).toHaveBeenCalledTimes(1);
  });
});

describe("connecting an Excel tracker", () => {
  it("keeps the queued Sheets writes until told to discard, then signs out", async () => {
    const { service, createExcel, sheets, signOut, handles } = await setup();
    await service.create({ type: "google-sheets", statusMode: "single" });
    sheets.state.offline = true;
    expect((await service.write(job("Acme"))).status).toBe("queued");
    await expect(createExcel()).rejects.toMatchObject({
      code: "PendingWrites",
    });
    expect(signOut).not.toHaveBeenCalled();
    const { snapshot } = await service.create({
      type: "excel",
      statusMode: "single",
      fileId: ID,
      discardPending: true,
    });

    expect(snapshot).toMatchObject({
      backend: "excel",
      source: { id: ID, name: "Jobs.xlsx" },
      pendingWrites: 0,
    });
    expect(signOut).toHaveBeenCalledTimes(1);
    expect([...handles.map.keys()]).toEqual([ID]);
    await createExcel();
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("stays connected when the sign-out fails", async () => {
    const { service, createExcel, signOut } = await setup();
    signOut.mockRejectedValue(new Error("offline"));
    await service.create({ type: "google-sheets", statusMode: "single" });
    await createExcel();
    expect(must(await readBackendConfig()).type).toBe("excel");
  });

  it("opens an existing file, keeping the id of the same file picked again", async () => {
    const { service, createExcel, file, handles } = await setup();
    await createExcel();
    const again = new FakeFileHandle("Jobs.xlsx", file.bytes);
    await handles.put(OTHER, again.asHandle());
    file.fail("getFile", "NotFoundError", 5);
    const snapshot = await service.open({
      type: "excel",
      fileId: OTHER,
      name: "Jobs.xlsx",
    });
    expect(snapshot.source?.id).toBe(ID);
    expect(await handles.get(ID)).toBe(again.asHandle());
    expect(handles.map.size).toBe(1);
  });

  it("stores nothing when the file is refused", async () => {
    const { service, file } = await setup();
    file.edit(new Uint8Array([1, 2, 3]));
    await expect(
      service.open({ type: "excel", fileId: ID, name: "Jobs.xlsx" }),
    ).rejects.toMatchObject({ code: "FileProblem" });
    expect(await readBackendConfig()).toBeNull();
    await expect(
      service.inspect({ type: "excel", fileId: ID }),
    ).rejects.toMatchObject({
      message: `“Jobs.xlsx” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    });
  });

  it("disconnect forgets the file without touching it", async () => {
    const { service, createExcel, file, handles } = await setup();
    await createExcel();
    const bytes = file.bytes;
    const writables = file.writables;
    const snapshot = await service.disconnect();
    expect(snapshot.backend).toBeNull();
    expect(await readBackendConfig()).toBeNull();
    expect(handles.map.size).toBe(0);
    expect(file.bytes).toBe(bytes);
    expect(file.writables).toBe(writables);
  });
});
