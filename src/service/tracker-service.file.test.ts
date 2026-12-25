import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import type { TrackerErrorCode } from "@/errors";
import { MemoryBackend } from "@/backends/memory";
import type { BackendFactory, BackendHandle } from "./types";
import { SWITCHED } from "./contract/outcomes";
import { writeSnapshot, type TrackerSnapshot } from "./contract/snapshot";
import { until } from "@@/test/helpers/until";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { stored } from "@@/test/helpers/tracker-service";
import { StampedBackend } from "@@/test/fakes/stamped-backend";
import { TrackerService } from "./tracker-service";
import { STORAGE_KEYS } from "@/platform/storage";
import { writeAccess } from "./access";
import { readBackendConfig, writeBackendConfig } from "./backend-config";
import type { WriteOp } from "@/backends/types";

const HOUR = 60 * 60 * 1000;
const EXCEL_CONFIG = {
  type: "excel-file" as const,
  id: "f1",
  name: "Jobs.xlsx",
};

/** A service over one StampedBackend, with a clock the test moves. */
async function fileTracker() {
  const backend = await StampedBackend.create();
  const clock = { now: 1000 };
  const handle: BackendHandle = {
    backend,
    kind: "excel-file",
    config: EXCEL_CONFIG,
    source: { id: "f1", name: "Jobs.xlsx" },
  };
  const backends = fixedFactory(handle);
  const now = () => clock.now;
  const service = new TrackerService({ backends, now });
  /** A second service over the same storage: what a worker restart builds. */
  const restarted = () => new TrackerService({ backends, now });
  return { backend, clock, service, restarted };
}

const insert = (company: string): WriteOp => ({
  type: "insertRow",
  fields: { company, title: "Engineer" },
});

const queueEntries = async (): Promise<unknown> =>
  (await fakeBrowser.storage.local.get(STORAGE_KEYS.queue))[STORAGE_KEYS.queue];

describe("file trackers (excel HLD §6)", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  describe("write", () => {
    it("lands ten writes started together, in order, and never queues them", async () => {
      const { backend, service } = await fileTracker();
      const outcomes = await Promise.all(
        Array.from({ length: 10 }, (_, i) => service.write(insert(`Co ${i}`))),
      );
      expect(outcomes.map((o) => o.status)).toEqual(Array(10).fill("done"));
      expect(backend.writes).toEqual(
        Array.from({ length: 10 }, (_, i) => `insertRow Co ${i}`),
      );
      expect(await queueEntries()).toBeUndefined();
    });

    it("answers done with the write's result and reads the file again", async () => {
      const { backend, service } = await fileTracker();
      const outcome = await service.write(insert("Acme"));
      expect(outcome).toEqual({
        status: "done",
        result: expect.objectContaining({ key: expect.any(String) }),
      });
      expect((await stored())?.rows.map((r) => r.company)).toEqual(["Acme"]);
      expect(backend.reads).toBe(1);
    });

    it("runs a formatting pass after addLabels, quietly, then reads", async () => {
      const { backend, service } = await fileTracker();
      const outcome = await service.write({
        type: "addLabels",
        defs: [{ label: "Offer", category: "Status" }],
      });
      expect(outcome).toEqual({ status: "done", result: null });
      expect(backend.writes).toEqual(["addLabels", "ensureFormatting"]);
      expect(backend.reads).toBe(1);
    });

    it("a Conflict reloads the file and reports the conflict", async () => {
      const { backend, clock, service } = await fileTracker();
      clock.now = 5000;
      backend.failWrite("Conflict");
      const outcome = await service.write(insert("Acme"));
      expect(outcome).toEqual({
        status: "failed",
        error: { code: "Conflict", message: "Simulated Conflict" },
      });
      const snap = await stored();
      expect(snap?.error).toBeUndefined();
      expect(snap?.loadedAt).toBe(5000);
      expect(snap?.readOnly).toBe(false);
      expect(backend.reads).toBe(1);
    });

    it("a File error keeps the rows and marks the copy read-only without reading again", async () => {
      const { backend, clock, service } = await fileTracker();
      await service.write(insert("Acme"));
      const before = await stored();
      clock.now = 2000;
      backend.failWrite("FileLocked");
      const outcome = await service.write(insert("Beta"));
      expect(outcome).toEqual({
        status: "failed",
        error: { code: "FileLocked", message: "Simulated FileLocked" },
      });
      expect(await stored()).toEqual({
        ...before,
        readOnly: true,
        stale: true,
        error: { code: "FileLocked", message: "Simulated FileLocked" },
        writeFailedAt: 2000,
      });
      expect(backend.reads).toBe(1);
    });

    it("keeps the write error for load until a real read, and refresh clears it", async () => {
      const { backend, clock, service } = await fileTracker();
      await service.load();
      clock.now = 2000;
      backend.failWrite("FileLocked");
      await service.write(insert("Acme"));
      const shown = await service.load({ maxAgeMs: 30_000 });
      expect(shown.error).toEqual({
        code: "FileLocked",
        message: "Simulated FileLocked",
      });
      expect(backend.reads).toBe(1);
      backend.failWrite();
      const refreshed = await service.load({ maxAgeMs: 0 });
      expect(refreshed.error).toBeUndefined();
      expect(refreshed.writeFailedAt).toBeUndefined();
      expect(refreshed.readOnly).toBe(false);
      expect(backend.reads).toBe(2);
    });

    it("ignores the view-only access the sheets path refuses", async () => {
      const { service } = await fileTracker();
      await writeBackendConfig(EXCEL_CONFIG);
      await writeAccess("excel-file:f1", "read-only", 0);
      expect((await service.write(insert("Acme"))).status).toBe("done");
    });

    it("a Google Sheets write still goes through the queue", async () => {
      const sheets = new MemoryBackend();
      await sheets.ensureSchema();
      sheets.failNext("Offline");
      const service = new TrackerService({
        backends: fixedFactory({
          backend: sheets,
          kind: "google-sheets",
          config: { type: "google-sheets", id: "m1" },
          source: { name: "Mem", id: "m1" },
        }),
        now: () => 1000,
      });
      const outcome = await service.write(insert("Acme"));
      expect(outcome.status).toBe("queued");
      expect(await queueEntries()).toHaveLength(1);
    });
  });

  describe("load", () => {
    it("serves the stored copy of an unchanged file after an hour", async () => {
      const { backend, clock, service } = await fileTracker();
      await service.load();
      clock.now += HOUR;
      const snap = await service.load({ maxAgeMs: 30_000 });
      expect(snap.loadedAt).toBe(1000);
      expect(backend.reads).toBe(1);
    });

    it("reads a file whose stamp changed", async () => {
      const { backend, clock, service } = await fileTracker();
      await service.load();
      backend.touch();
      clock.now += HOUR;
      const snap = await service.load({ maxAgeMs: 30_000 });
      expect(snap.loadedAt).toBe(clock.now);
      expect(snap.stamp).toBe("s2");
      expect(backend.reads).toBe(2);
    });

    it("maxAgeMs 0 always reads", async () => {
      const { backend, service } = await fileTracker();
      await service.load();
      await service.load({ maxAgeMs: 0 });
      expect(backend.reads).toBe(2);
    });

    it("serves a write-failed copy while it is younger than maxAgeMs", async () => {
      const { backend, clock, service } = await fileTracker();
      await service.load();
      clock.now = 2000;
      backend.failWrite("FileLocked");
      await service.write(insert("Acme"));
      clock.now = 2000 + 29_999;
      await service.load({ maxAgeMs: 30_000 });
      expect(backend.reads).toBe(1);
      clock.now = 2000 + 30_000;
      const snap = await service.load({ maxAgeMs: 30_000 });
      expect(backend.reads).toBe(2);
      expect(snap.error).toBeUndefined();
    });

    it("reads when the stamp cannot be checked", async () => {
      const { backend, service } = await fileTracker();
      await service.load();
      backend.failRead("FileUnreadable");
      const snap = await service.load({ maxAgeMs: 30_000 });
      expect(backend.reads).toBe(2);
      expect(snap.error?.code).toBe("FileUnreadable");
    });

    it("a failed read of a file keeps its stamp and marks it read-only", async () => {
      const { backend, service } = await fileTracker();
      await service.load();
      backend.failRead("FileMissing");
      const snap = await service.load({ maxAgeMs: 0 });
      expect(snap.stamp).toBe("s1");
      expect(snap.readOnly).toBe(true);
      expect(snap.stale).toBe(true);
      expect(snap.rows).toEqual([]);
    });
  });

  describe("check", () => {
    it("reads when there is no stored snapshot", async () => {
      const { backend, service } = await fileTracker();
      await service.check();
      expect(backend.reads).toBe(1);
      expect((await stored())?.stamp).toBe("s1");
    });

    it("reads when the stamp differs", async () => {
      const { backend, service } = await fileTracker();
      await service.load();
      backend.touch();
      await service.check();
      expect(backend.reads).toBe(2);
      expect((await stored())?.stamp).toBe("s2");
    });

    it("reads when the stamp cannot be checked and the stored error differs", async () => {
      const { backend, service } = await fileTracker();
      await service.load();
      backend.failRead("FileUnreadable");
      await service.check();
      expect(backend.reads).toBe(2);
      expect((await stored())?.error?.code).toBe("FileUnreadable");
    });

    it("does nothing when the stamp cannot be checked and the stored error has the same code", async () => {
      const { backend, service } = await fileTracker();
      backend.failRead("FileLocked");
      await service.load();
      const before = await stored();
      await service.check();
      expect(backend.reads).toBe(1);
      expect(await stored()).toEqual(before);
    });

    it.each<TrackerErrorCode>([
      "FileAccess",
      "FileMissing",
      "FileNotHere",
      "FileLocked",
    ])(
      "reads when the stored error is %s and no write failed",
      async (code) => {
        const { backend, service } = await fileTracker();
        await service.load();
        backend.failRead(code);
        await service.load({ maxAgeMs: 0 });
        backend.failRead();
        await service.check();
        expect(backend.reads).toBe(3);
        expect((await stored())?.error).toBeUndefined();
      },
    );

    it("does nothing for another stored error when no write failed", async () => {
      const { backend, service } = await fileTracker();
      await service.load();
      backend.failRead("FileReadOnly");
      await service.load({ maxAgeMs: 0 });
      backend.failRead();
      const before = await stored();
      await service.check();
      expect(backend.reads).toBe(2);
      expect(await stored()).toEqual(before);
    });

    it("keeps a FileLocked write notice until the stamp changes or a read", async () => {
      const { backend, clock, service } = await fileTracker();
      await service.load();
      clock.now = 2000;
      backend.failWrite("FileLocked");
      await service.write(insert("Acme"));
      const before = await stored();
      await service.check();
      expect(backend.reads).toBe(1);
      expect(await stored()).toEqual(before);
    });

    it.each<TrackerErrorCode>(["FileAccess", "FileMissing", "FileNotHere"])(
      "reads when a %s write failed and the file is back under the same stamp",
      async (code) => {
        const { backend, clock, service } = await fileTracker();
        await service.load();
        clock.now = 2000;
        backend.failWrite(code);
        await service.write(insert("Acme"));
        expect(backend.reads).toBe(1);
        backend.failWrite();
        await service.check();
        expect(backend.reads).toBe(2);
        expect((await stored())?.error).toBeUndefined();
        expect((await stored())?.writeFailedAt).toBeUndefined();
      },
    );

    it("keeps a FileReadOnly write notice when the stamp is unchanged", async () => {
      const { backend, clock, service } = await fileTracker();
      await service.load();
      clock.now = 2000;
      backend.failWrite("FileReadOnly");
      await service.write(insert("Acme"));
      backend.failWrite();
      const before = await stored();
      await service.check();
      expect(backend.reads).toBe(1);
      expect(await stored()).toEqual(before);
    });

    it("does nothing when the stamp matches and there is no error", async () => {
      const { backend, service } = await fileTracker();
      await service.load();
      const before = await stored();
      await service.check();
      expect(backend.reads).toBe(1);
      expect(await stored()).toEqual(before);
    });

    it("does nothing for a Google Sheets tracker", async () => {
      const service = new TrackerService({
        backends: fixedFactory({
          backend: new MemoryBackend(),
          kind: "google-sheets",
          config: { type: "google-sheets", id: "m1" },
          source: { name: "Mem", id: "m1" },
        }),
        now: () => 1000,
      });
      await service.check();
      expect(await stored()).toBeUndefined();
    });
  });

  describe("restart", () => {
    it("a new service over the same storage writes nothing by itself", async () => {
      const { backend, service, restarted } = await fileTracker();
      await service.write(insert("Acme"));
      const writes = [...backend.writes];
      const before = await stored();
      await restarted().retry();
      expect(backend.writes).toEqual(writes);
      expect(await stored()).toEqual(before);
      expect(await queueEntries()).toBeUndefined();
    });
  });
});

describe("a write goes only to the tracker it was made for (excel HLD §6)", () => {
  const TRACKER_X = { type: "excel-file" as const, id: "X", name: "X.xlsx" };
  const TRACKER_Y = { type: "excel-file" as const, id: "Y", name: "Y.xlsx" };

  beforeEach(() => {
    fakeBrowser.reset();
  });

  /** Two files behind one factory; the stored config says which one is current. */
  async function twoFiles() {
    const bx = await StampedBackend.create();
    const by = await StampedBackend.create();
    const hx: BackendHandle = {
      backend: bx,
      kind: "excel-file",
      config: TRACKER_X,
      source: { id: "X", name: "X.xlsx" },
    };
    const hy: BackendHandle = {
      backend: by,
      kind: "excel-file",
      config: TRACKER_Y,
      source: { id: "Y", name: "Y.xlsx" },
    };
    let calls = 0;
    const backends: BackendFactory = {
      ...fixedFactory(null),
      async current() {
        calls += 1;
        const c = await readBackendConfig();
        return c?.id === "X" ? hx : c?.id === "Y" ? hy : null;
      },
    };
    return { bx, by, backends, calls: () => calls };
  }

  it("a write made for X does not land in Y when the config switched while it waited", async () => {
    const { bx, by, backends, calls } = await twoFiles();
    await writeBackendConfig(TRACKER_X);
    const service = new TrackerService({ backends, now: () => 1000 });
    // A load holds the chain at its file read until the test lets it go.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const read = bx.load.bind(bx);
    bx.load = async () => {
      await held;
      return read();
    };
    const loading = service.load({ maxAgeMs: 0 });
    const writing = service.write({
      type: "insertRow",
      fields: { company: "Acme", title: "Engineer" },
    });
    // The load and the write have both read the config: X.
    await until(() => expect(calls()).toBeGreaterThanOrEqual(2));
    await writeBackendConfig(TRACKER_Y);
    release();
    await loading;
    expect(await writing).toEqual({ status: "failed", error: SWITCHED });
    expect(bx.writes).toEqual([]);
    expect(by.writes).toEqual([]);
  });

  it("a File error does not mark a stored copy of another file", async () => {
    const { bx, backends } = await twoFiles();
    await writeBackendConfig(TRACKER_X);
    const other: TrackerSnapshot = {
      backend: "excel-file",
      source: { id: "Y", name: "Y.xlsx" },
      schema: null,
      rows: [],
      unknownLabels: [],
      loadedAt: 1,
      stale: false,
      pendingWrites: 0,
      readOnly: false,
    };
    await writeSnapshot(other);
    bx.failWrite("FileLocked");
    const service = new TrackerService({ backends, now: () => 2000 });
    const outcome = await service.write({
      type: "insertRow",
      fields: { company: "Acme", title: "Engineer" },
    });
    expect(outcome.status).toBe("failed");
    expect(await stored()).toEqual(other);
  });
});
