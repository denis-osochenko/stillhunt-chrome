import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { SheetsClient } from "@/backends/google-sheets/client";
import { googleSheetsProvider } from "@/backends/google-sheets/provider";
import type {
  BackendConfig,
  BackendProvider,
  TrackerBackend,
} from "@/backends/types";
import { TrackerError, type TrackerErrorCode } from "@/errors";
import type { PageSnapshot } from "@/tracker/page-view";
import { CONTENT_SENDER, PAGE_SENDER, sendAs } from "@@/test/helpers/rpc";
import { seeded, stored } from "@@/test/helpers/tracker-service";
import { must } from "@@/test/helpers/must";
import { writeBackendConfig } from "./backend-config";
import { createBackendFactory } from "./backend-factory";
import { WriteQueue } from "./queue";
import { TrackerService } from "./tracker-service";
import { startWorker } from "./worker";

const insert = (company: string) =>
  ({ type: "insertRow", fields: { company, title: "Eng" } }) as const;
const FILE_STATES = ["AccessNeeded", "FileProblem", "FileNotHere"] as const;
const CONFIG: BackendConfig = { type: "excel", id: "f1", name: "Jobs.xlsx" };

/** A local tracker file: a MemoryBackend behind a provider with `local: true`. */
async function fakeFile() {
  const memory = await seeded();
  const file = {
    memory,
    /** While set, every read and write of the file fails with it. */
    broken: undefined as TrackerErrorCode | undefined,
    stamp: 1,
    reads: 0,
    writes: [] as string[],
  };
  const check = () => {
    if (file.broken)
      throw new TrackerError(file.broken, `Simulated ${file.broken}`);
  };
  const write = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    check();
    file.writes.push(name);
    const out = await fn();
    file.stamp++;
    return out;
  };
  const backend: TrackerBackend = {
    async load() {
      file.reads++;
      check();
      return { ...(await memory.load()), fileStamp: `s${file.stamp}` };
    },
    insertRow: (f) => write(`insert ${f.company}`, () => memory.insertRow(f)),
    setStatus: (r, l, e) => write("setStatus", () => memory.setStatus(r, l, e)),
    updateCells: (r, c, e) =>
      write("updateCells", () => memory.updateCells(r, c, e)),
    undoStatus: (r, u, d, e) =>
      write("undoStatus", () => memory.undoStatus(r, u, d, e)),
    ensureSchema: () => write("ensureSchema", () => memory.ensureSchema()),
    ensureFormatting: () =>
      write("ensureFormatting", () => memory.ensureFormatting()),
    setStatusMode: (m) => write("setStatusMode", () => memory.setStatusMode(m)),
    addLabels: (d) => write("addLabels", () => memory.addLabels(d)),
    setSetting: (k, v) => write("setSetting", () => memory.setSetting(k, v)),
  };
  return { file, backend };
}

async function setup(config: BackendConfig | null = CONFIG) {
  const { file, backend } = await fakeFile();
  const create = vi.fn(
    async (o: { title: string; fileId?: string }): Promise<BackendConfig> => ({
      type: "excel",
      id: o.fileId ?? "",
      name: o.title,
    }),
  );
  /** What `sh:backend` held at each release. */
  const releases: { id: string | null; stored: unknown }[] = [];
  const excel: BackendProvider = {
    type: "excel",
    local: true,
    build: () => backend,
    create,
    inspect: () => Promise.reject(new TrackerError("Unknown")),
    release: async (id) => {
      const s = await fakeBrowser.storage.sync.get("sh:backend");
      releases.push({ id, stored: s["sh:backend"] });
    },
  };
  const token = vi.fn(async () => "tok");
  const sheets = googleSheetsProvider(
    new SheetsClient({ token, dropToken: async () => {}, fetch: vi.fn() }),
  );
  const canEdit = vi.spyOn(sheets, "canEdit");
  const backends = createBackendFactory({ providers: [sheets, excel] });
  if (config) await writeBackendConfig(config);
  let t = 1000;
  const service = new TrackerService({ backends, now: () => t++ });
  return {
    file,
    service,
    backends,
    create,
    releases,
    token,
    canEdit,
  };
}

const queue = () => new WriteQueue({ now: () => 1 });
const companies = (s: { rows: { company: string }[] } | undefined) =>
  must(s).rows.map((r) => r.company);

beforeEach(() => fakeBrowser.reset());

describe("TrackerService with a local tracker: loading (Excel HLD §5)", () => {
  it("reads the file on every load, whatever maxAgeMs says", async () => {
    const { file, service } = await setup();
    await service.load({ maxAgeMs: 30_000 });
    await service.load({ maxAgeMs: 30_000 });
    expect(file.reads).toBe(2);
  });

  it("puts the file's stamp into the snapshot", async () => {
    const { service } = await setup();
    const snap = await service.load();
    expect(snap).toMatchObject({
      backend: "excel",
      source: { id: "f1", name: "Jobs.xlsx" },
      fileStamp: "s1",
      stale: false,
      readOnly: false,
    });
    expect(await stored()).toEqual(snap);
  });

  it("concurrent loads share one read, a load asked for after it began reads again", async () => {
    const { file, service } = await setup();
    await Promise.all([service.load(), service.load()]);
    expect(file.reads).toBe(1);
    let late: Promise<unknown> | undefined;
    const load = file.memory.load.bind(file.memory);
    vi.spyOn(file.memory, "load").mockImplementationOnce(async () => {
      late = service.load();
      return load();
    });
    await service.load();
    await late;
    expect(file.reads).toBe(3);
  });

  it.each(FILE_STATES)(
    "%s keeps the last rows read-only until a later read succeeds",
    async (code) => {
      const { file, service } = await setup();
      await service.write(insert("Acme"));
      const good = await service.load();
      file.broken = code;
      const bad = await service.load({ maxAgeMs: 30_000 });
      expect(bad).toMatchObject({
        backend: "excel",
        stale: true,
        readOnly: true,
        error: { code },
        loadedAt: good.loadedAt,
        fileStamp: good.fileStamp,
        pendingWrites: 0,
      });
      expect(bad.rows).toEqual(good.rows);
      expect(bad.schema).toEqual(good.schema);
      expect(await stored()).toEqual(bad);
      expect(companies(await service.load())).toEqual(["Acme"]); // twice: nothing dropped
      file.broken = undefined;
      const back = await service.load();
      expect(back).toMatchObject({ stale: false, readOnly: false });
      expect(back.error).toBeUndefined();
    },
  );

  it("a file never opened here is its own state, not NotConfigured", async () => {
    const { file, service } = await setup();
    file.broken = "FileNotHere";
    expect(await service.load()).toMatchObject({
      backend: "excel",
      source: { id: "f1", name: "Jobs.xlsx" },
      rows: [],
      loadedAt: null,
      readOnly: true,
      error: { code: "FileNotHere" },
    });
  });
});

describe("TrackerService with a local tracker: the profile's tracker changes (Excel PRD §7.3)", () => {
  it("shows the tracker another computer chose", async () => {
    const { file, service } = await setup();
    await service.load();
    file.broken = "FileNotHere";
    await writeBackendConfig({ type: "excel", id: "f2", name: "Other.xlsx" });
    await service.configChanged();
    expect(await stored()).toMatchObject({
      source: { id: "f2", name: "Other.xlsx" },
      rows: [],
      error: { code: "FileNotHere" },
    });
  });

  it("shows a tracker that arrives when there was none", async () => {
    const { service } = await setup(null);
    await service.load();
    expect((await stored())?.backend).toBeNull();
    await writeBackendConfig(CONFIG);
    await service.configChanged();
    expect(await stored()).toMatchObject({ backend: "excel" });
  });

  it("reads nothing when the config names the tracker already shown", async () => {
    const { file, service } = await setup();
    await service.load();
    const reads = file.reads;
    await service.configChanged();
    expect(file.reads).toBe(reads);
  });
});

describe("TrackerService with a local tracker: writing (Excel HLD §6)", () => {
  it("saves at once, outside the queue, and publishes the new content", async () => {
    const { file, service } = await setup();
    await service.load();
    let during: unknown;
    const insertRow = file.memory.insertRow.bind(file.memory);
    vi.spyOn(file.memory, "insertRow").mockImplementationOnce(async (f) => {
      during = [await queue().length(), (await stored())?.pending];
      return insertRow(f);
    });
    const out = await service.write(insert("Acme"));
    expect(out).toMatchObject({ status: "done" });
    expect(out).toHaveProperty("result.rowNumber", 2);
    expect(during).toEqual([0, []]);
    const snap = await stored();
    expect(companies(snap)).toEqual(["Acme"]);
    expect(snap).toMatchObject({ pendingWrites: 0, pending: [] });
  });

  it("several writes in a row all run, in order", async () => {
    const { file, service } = await setup();
    const out = await Promise.all(
      ["A", "B", "C"].map((c) => service.write(insert(c))),
    );
    expect(out.map((o) => o.status)).toEqual(["done", "done", "done"]);
    expect(file.writes).toEqual(["insert A", "insert B", "insert C"]);
    expect((await stored())?.rows).toHaveLength(3);
  });

  it.each(["Offline", "RateLimited", "Unknown", "Conflict"] as const)(
    "a %s failure is tried once and never queued",
    async (code) => {
      const { file, service } = await setup();
      const spy = vi.spyOn(file.memory, "insertRow");
      file.memory.failNext(code);
      expect(await service.write(insert("Acme"))).toMatchObject({
        status: "failed",
        error: { code },
      });
      await service.retry();
      expect(spy).toHaveBeenCalledTimes(1);
      expect(await queue().length()).toBe(0);
      expect((await stored())?.rows).toEqual([]);
    },
  );

  it("a refused change publishes what the file holds now", async () => {
    const { file, service } = await setup();
    await service.load();
    await file.memory.insertRow({ company: "Elsewhere", title: "Eng" });
    const out = await service.write(insert("Elsewhere"));
    expect(out).toMatchObject({
      status: "failed",
      error: { code: "Duplicate" },
    });
    const snap = await stored();
    expect(companies(snap)).toEqual(["Elsewhere"]);
    expect(snap).toMatchObject({ stale: false, pendingWrites: 0, pending: [] });
    expect(snap?.error).toBeUndefined();
  });

  it.each(FILE_STATES)(
    "%s while saving publishes the previous copy with the reason, without reading again",
    async (code) => {
      const { file, service } = await setup();
      await service.write(insert("Acme"));
      const before = must(await stored());
      file.broken = code;
      const reads = file.reads;
      expect(await service.write(insert("Other"))).toMatchObject({
        status: "failed",
        error: { code, message: `Simulated ${code}` },
      });
      expect(file.reads).toBe(reads);
      expect(await stored()).toMatchObject({
        rows: before.rows,
        loadedAt: before.loadedAt,
        stale: true,
        readOnly: true,
        error: { code },
        pendingWrites: 0,
        pending: [],
      });
    },
  );

  it("a tracker read-only because of its file still tries a write", async () => {
    const { file, service } = await setup();
    file.broken = "AccessNeeded";
    expect((await service.load()).readOnly).toBe(true);
    file.broken = undefined; // access is back
    expect(await service.write(insert("Acme"))).toMatchObject({
      status: "done",
    });
    expect(await stored()).toMatchObject({ readOnly: false, stale: false });
  });

  it("a saved change stays done when the file cannot be read back", async () => {
    const { file, service } = await setup();
    await service.load();
    const insertRow = file.memory.insertRow.bind(file.memory);
    vi.spyOn(file.memory, "insertRow").mockImplementationOnce(async (f) => {
      const ref = await insertRow(f);
      file.memory.failNext("FileProblem");
      return ref;
    });
    expect(await service.write(insert("Acme"))).toMatchObject({
      status: "done",
    });
    expect(await stored()).toMatchObject({
      stale: true,
      readOnly: true,
      error: { code: "FileProblem" },
    });
  });

  it("a saved change stays done when publishing it fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { file, service } = await setup();
    vi.spyOn(WriteQueue.prototype, "dropped").mockRejectedValueOnce(
      new Error("storage"),
    );
    expect(await service.write(insert("Acme"))).toMatchObject({
      status: "done",
    });
    expect(file.writes).toEqual(["insert Acme"]);
    vi.restoreAllMocks();
  });

  it("a failed change keeps its reason when publishing fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { file, service } = await setup();
    vi.spyOn(WriteQueue.prototype, "dropped").mockRejectedValueOnce(
      new Error("storage"),
    );
    file.broken = "FileProblem";
    expect(await service.write(insert("Acme"))).toMatchObject({
      status: "failed",
      error: { code: "FileProblem" },
    });
    vi.restoreAllMocks();
  });

  it("new labels get their colour rules", async () => {
    const { file, service } = await setup();
    await service.write({
      type: "addLabels",
      defs: [{ label: "Ghosted", category: "" }],
    });
    expect(file.writes).toEqual(["addLabels", "ensureFormatting"]);
  });

  it("an edit made for another tracker is refused and reported", async () => {
    const { file, service } = await setup();
    const switching = service.open({
      type: "excel",
      fileId: "f2",
      name: "Other.xlsx",
    });
    const late = service.write(insert("Late")); // sees f1, runs after the switch
    await switching;
    expect(await late).toMatchObject({
      status: "failed",
      error: { code: "Conflict" },
    });
    expect(file.writes).not.toContain("insert Late");
  });

  it("an entry found in the queue never reaches a local file", async () => {
    const { file, service } = await setup();
    await queue().push(insert("Old"), "google-sheets:m1");
    await queue().push(insert("Odd"), "excel:f1");
    await queue().push(insert("Bare"));
    await service.retry();
    expect(file.writes).toEqual([]);
    expect(await queue().length()).toBe(0);
    expect((await stored())?.failed?.map((f) => f.error.code)).toEqual([
      "Conflict",
      "Conflict",
      "Conflict",
    ]);
  });
});

describe("TrackerService with a local tracker: connecting (Excel HLD §4)", () => {
  const target = { type: "excel", fileId: "f2", fileName: "New" };

  it("create passes the picked file and releases the others once stored", async () => {
    const { service, create, releases } = await setup();
    const out = await service.create({
      type: "excel",
      statusMode: "single",
      title: "New",
      fileId: "f2",
    });
    expect(create).toHaveBeenCalledWith({
      title: "New",
      statusMode: "single",
      fileId: "f2",
    });
    expect(out.snapshot.source).toEqual({ id: "f2", name: "New" });
    expect(releases).toEqual([{ id: "f2", stored: target }]);
  });

  it("open releases the others once stored", async () => {
    const { service, releases } = await setup();
    await service.open({ type: "excel", fileId: "f2", name: "New" });
    expect(releases).toEqual([{ id: "f2", stored: target }]);
  });

  it("disconnect releases every file once the config is gone", async () => {
    const { service, releases } = await setup();
    const snap = await service.disconnect();
    expect(snap.error?.code).toBe("NotConfigured");
    expect(releases).toEqual([{ id: null, stored: undefined }]);
  });

  it("a failed create or open releases nothing and keeps the tracker", async () => {
    const { file, service, create, releases } = await setup();
    create.mockRejectedValueOnce(new TrackerError("FileProblem", "no"));
    await expect(
      service.create({ type: "excel", statusMode: "single", fileId: "f2" }),
    ).rejects.toMatchObject({ code: "FileProblem" });
    file.broken = "FileProblem";
    await expect(
      service.open({ type: "excel", fileId: "f2", name: "New" }),
    ).rejects.toMatchObject({ code: "FileProblem" });
    expect(releases).toEqual([]);
    expect((await service.load()).source?.id).toBe("f1");
  });

  it("pending Google writes block a switch until they are discarded", async () => {
    const { service, releases } = await setup({
      type: "google-sheets",
      id: "m1",
    });
    await queue().push(insert("Waiting"), "google-sheets:m1");
    const open = { type: "excel", fileId: "f2", name: "New" } as const;
    await expect(service.open(open)).rejects.toMatchObject({
      code: "PendingWrites",
    });
    await expect(
      service.create({ type: "excel", statusMode: "single", fileId: "f2" }),
    ).rejects.toMatchObject({ code: "PendingWrites" });
    expect(releases).toEqual([]);
    expect(await queue().length()).toBe(1);
    await service.open({ ...open, discardPending: true });
    expect(await queue().length()).toBe(0);
  });
});

describe("TrackerService with a local tracker: no Google (Excel HLD §11)", () => {
  function start(s: Awaited<ReturnType<typeof setup>>) {
    startWorker({
      service: s.service,
      invalidate: s.backends.invalidate,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
      now: () => 1000,
    });
  }

  it("a sign-out and a reconnect leave it usable without a token or an access check", async () => {
    const s = await setup();
    start(s);
    await sendAs(PAGE_SENDER, {
      rpc: "auth.changed",
      params: { signedIn: false },
    });
    expect(await stored()).toMatchObject({ stale: false, readOnly: false });
    const snap = await s.service.reconnect();
    expect(snap).toMatchObject({ stale: false, readOnly: false });
    expect(snap.error).toBeUndefined();
    expect(s.token).not.toHaveBeenCalled();
    expect(s.canEdit).not.toHaveBeenCalled();
  });

  it("every forced page load from a job site reads the file", async () => {
    const s = await setup();
    start(s);
    const force = () =>
      sendAs(CONTENT_SENDER, { rpc: "page.load", params: { force: true } });
    await force();
    const reads = s.file.reads;
    s.file.broken = "FileProblem";
    const res = (await force()) as { value: PageSnapshot };
    expect(s.file.reads).toBe(reads + 1);
    expect(res.value.error).toEqual({
      code: "FileProblem",
      message: "Simulated FileProblem",
    });
    expect(res.value.loadedAt).not.toBeNull();
  });
});
