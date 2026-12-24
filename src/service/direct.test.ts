import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import type { WriteOp } from "@/backends/types";
import {
  TrackerError,
  type TrackerErrorCode,
  type TrackerErrorInfo,
} from "@/errors";
import { FakeDisk } from "@@/test/fakes/excel/file-handle";
import { backendFor, JOBS, trackerDisk } from "@@/test/helpers/excel-tracker";
import { excelService } from "@@/test/helpers/excel-service";
import { stored } from "@@/test/helpers/tracker-service";
import { readXlsx } from "@@/test/helpers/xlsx";
import {
  failedSave,
  refusedByFile,
  sameFailure,
  stampOnFailure,
  storedCopy,
} from "./direct";
import type { TrackerSnapshot } from "./contract/snapshot";
import type { BackendHandle } from "./types";

const add = (company: string): WriteOp => ({
  type: "insertRow",
  fields: { company, title: "Dev", status: "Saved" },
});
const setStatus = (label: string, expected: string[]): WriteOp => ({
  type: "setStatus",
  ref: { key: "globex\0designer", rowNumber: 2 },
  label,
  expected,
});
const companies = (s: TrackerSnapshot | undefined) =>
  s?.rows.map((r) => r.company);
/** The tracker with one cell changed, as another program would save it. */
const changed = async (from: string, to: string): Promise<Uint8Array> =>
  (
    await trackerDisk({
      rows: JOBS.map((r) => r.map((v) => (v === from ? to : v))),
    })
  ).bytes;

async function opened(over: { now?: () => number } = {}) {
  const disk = await trackerDisk();
  const { service, handles } = excelService({ f1: disk }, over);
  const snap = await service.open({
    type: "excel",
    fileId: "f1",
    name: disk.name,
  });
  return { disk, service, handles, snap };
}

describe("an Excel tracker through the service", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("creates a tracker in the chosen file and connects it", async () => {
    const disk = new FakeDisk(new Uint8Array(), "Jobs.xlsx");
    const { service } = excelService({ f1: disk });
    const { snapshot } = await service.create({
      type: "excel",
      statusMode: "history",
      fileId: "f1",
    });
    expect(snapshot).toMatchObject({
      backend: "excel",
      source: { id: "f1", name: "Jobs.xlsx" },
      rows: [],
      stale: false,
    });
    expect(await fakeBrowser.storage.sync.get("sh:backend")).toEqual({
      "sh:backend": { type: "excel", fileId: "f1", fileName: "Jobs.xlsx" },
    });
  });

  it("opens an existing one with its jobs", async () => {
    const { snap } = await opened();
    expect(companies(snap)).toEqual(["Globex", "Acme", "Initech"]);
    expect(snap.fileStamp).toBeDefined();
  });

  it("returns the stored copy while the file is unchanged, however old it is", async () => {
    let now = 1000;
    const { disk, service, snap } = await opened({ now: () => now });
    now += 24 * 3600 * 1000;
    const reads = disk.reads;
    expect(await service.load({ maxAgeMs: 1 })).toEqual(snap);
    await service.check();
    expect(disk.reads).toBe(reads);
  });

  it("reads again on Refresh, and when another program changed the file", async () => {
    const { disk, service } = await opened();
    const reads = disk.reads;
    await service.load();
    expect(disk.reads).toBeGreaterThan(reads);
    disk.replace(await changed("Globex", "Hooli"));
    await service.check();
    expect(companies(await stored())).toEqual(["Hooli", "Acme", "Initech"]);
  });

  it("check does nothing without a tracker", async () => {
    const { service } = excelService({});
    await service.check();
    expect(await stored()).toBeUndefined();
  });

  it("saves quick changes one after another, all of them, and publishes the last state", async () => {
    const { disk, service } = await opened();
    const outcomes = await Promise.all([
      service.write(add("One")),
      service.write(setStatus("Applied", ["Saved"])),
      service.write(add("Two")),
      service.write(setStatus("Tech interview", ["Applied"])),
    ]);
    expect(outcomes.map((o) => o.status)).toEqual(Array(4).fill("done"));
    const { tables } = await readXlsx(disk.bytes);
    const rows = tables.main.slice(1).map((r) => [r[0], r[2]]);
    expect(rows).toHaveLength(5);
    expect(rows).toEqual(
      expect.arrayContaining([
        ["One", "Saved"],
        ["Two", "Saved"],
        ["Globex", "Tech interview"],
      ]),
    );
    const now = await stored();
    expect(companies(now)?.sort()).toEqual(
      ["Acme", "Globex", "Initech", "One", "Two"].sort(),
    );
    expect(now?.pendingWrites).toBe(0);
    expect(await fakeBrowser.storage.local.get("sh:queue")).toEqual({});
  });

  it("refuses a change that conflicts with another program's, and shows what the file holds", async () => {
    const { disk, service } = await opened();
    const theirs = JOBS.map((r) =>
      r.map((v, i) => (r[0] === "Globex" && i === 2 ? "Rejected" : v)),
    );
    disk.replace((await trackerDisk({ rows: theirs })).bytes);
    const outcome = await service.write(setStatus("Applied", ["Saved"]));
    expect(outcome).toMatchObject({
      status: "failed",
      error: { code: "Conflict" },
    });
    const now = await stored();
    expect(now?.stale).toBe(false);
    expect(now?.rows.find((r) => r.company === "Globex")?.status).toEqual([
      "Rejected",
    ]);
  });

  it("a save the file refuses is reported, leaves the file alone and keeps the last good copy", async () => {
    const { disk, service } = await opened();
    const before = disk.bytes;
    disk.fail.createWritable = "NoModificationAllowedError";
    const outcome = await service.write(add("Hooli"));
    expect(outcome).toMatchObject({
      status: "failed",
      error: { code: "FileProblem", message: "another program is using it" },
    });
    expect(disk.bytes).toBe(before);
    expect(await stored()).toMatchObject({
      stale: true,
      error: { code: "FileProblem", message: "another program is using it" },
      rows: [
        { company: "Globex" },
        { company: "Acme" },
        { company: "Initech" },
      ],
    });

    // The unchanged file tells nothing new; the user's Refresh does.
    await service.check();
    expect((await stored())?.stale).toBe(true);
    disk.fail = {};
    await service.load();
    const now = await stored();
    expect(now?.stale).toBe(false);
    expect(now?.error).toBeUndefined();
  });

  it("a quick change that was saved stays shown when the file refuses the next one", async () => {
    const { disk, service } = await opened();
    // The second save of the two is refused.
    const close = disk.replace.bind(disk);
    disk.replace = (bytes) => {
      close(bytes);
      disk.fail.createWritable = "NoModificationAllowedError";
    };
    const [first, second] = await Promise.all([
      service.write(setStatus("Applied", ["Saved"])),
      service.write(add("Hooli")),
    ]);
    expect(first.status).toBe("done");
    expect(second).toMatchObject({
      status: "failed",
      error: { code: "FileProblem", message: "another program is using it" },
    });
    for (const check of [false, true]) {
      if (check) await service.check();
      const now = await stored();
      expect(now).toMatchObject({
        stale: true,
        error: { message: "another program is using it" },
      });
      expect(companies(now)).not.toContain("Hooli");
      expect(now?.rows.find((r) => r.company === "Globex")?.status).toEqual([
        "Applied",
      ]);
    }
  });

  it("a refused save also shows what another program changed before it", async () => {
    const { disk, service } = await opened();
    // Tidy already, so that reading it needs no save.
    const theirs = await trackerDisk({
      rows: JOBS.map((r) => r.map((v) => (v === "Acme" ? "Umbrella" : v))),
    });
    await backendFor(theirs).load();
    disk.replace(theirs.bytes);
    disk.fail.createWritable = "NoModificationAllowedError";
    await service.write(add("Hooli"));
    expect(companies(await stored())).toEqual([
      "Globex",
      "Umbrella",
      "Initech",
    ]);
    expect((await stored())?.stale).toBe(true);
  });

  it("a change it cannot read yet is tried again on every check", async () => {
    const { disk, service } = await opened();
    // Not tidy: reading it wants to save, which is refused as well.
    disk.replace(await changed("Acme", "Umbrella"));
    disk.fail.createWritable = "NoModificationAllowedError";
    await service.write(add("Hooli"));
    expect(await stored()).toMatchObject({
      stale: true,
      error: { message: "another program is using it" },
    });
    disk.fail = {};
    await service.check();
    expect(await stored()).toMatchObject({ stale: false });
    expect(companies(await stored())).toContain("Umbrella");
  });

  it("the next change by another program also ends that state", async () => {
    const { disk, service } = await opened();
    disk.fail.close = "NoModificationAllowedError";
    await service.write(add("Hooli"));
    disk.fail = {};
    disk.replace(await changed("Acme", "Umbrella"));
    await service.check();
    expect(await stored()).toMatchObject({ stale: false });
  });

  it("withdrawn access and its return are both noticed by the check", async () => {
    const { disk, service } = await opened();
    disk.permission = "prompt";
    await service.check();
    expect(await stored()).toMatchObject({
      stale: true,
      error: { code: "FileAccess" },
      rows: [{ company: "Globex" }, {}, {}],
    });
    disk.permission = "granted";
    await service.check();
    expect(await stored()).toMatchObject({ stale: false });
  });

  it("a problem that lasts is published once, and a damaged file is read once", async () => {
    const { disk, service } = await opened();
    const writes = vi.spyOn(fakeBrowser.storage.local, "set");
    disk.fail.getFile = "NotFoundError";
    await service.check();
    const published = writes.mock.calls.length;
    await service.check();
    await service.check();
    expect(writes.mock.calls).toHaveLength(published);
    expect((await stored())?.error?.message).toBe(
      "it was moved, renamed or deleted",
    );

    disk.fail = {};
    disk.replace(new TextEncoder().encode("junk"));
    await service.check();
    expect((await stored())?.error?.code).toBe("FileUnreadable");
    const reads = disk.reads;
    await service.check();
    expect(disk.reads).toBe(reads);
    disk.replace(await changed("Acme", "Umbrella"));
    await service.check();
    expect(companies(await stored())).toContain("Umbrella");
  });

  it("a file still being written when it was read is read again once it is whole", async () => {
    const { disk, service } = await opened();
    const whole = await changed("Designer", "Architect");
    disk.replace(whole.slice(0, whole.length / 2));
    // The other program finishes just after our read.
    const getFile = disk.handle.getFile.bind(disk.handle);
    disk.handle.getFile = async () => {
      const file = await getFile();
      const read = file.arrayBuffer.bind(file);
      file.arrayBuffer = async () => {
        const bytes = await read();
        if (disk.bytes.length < whole.length) disk.replace(whole);
        return bytes;
      };
      return file;
    };
    await service.check();
    expect((await stored())?.error?.code).toBe("FileUnreadable");
    await service.check();
    const now = await stored();
    expect(now).toMatchObject({ stale: false });
    expect(now?.rows[0]?.title).toBe("Architect");
  });

  it("a change made for a tracker that was switched away is not written to the new one", async () => {
    const other = await trackerDisk({}, {}, {});
    const { service, handles, disk } = await opened();
    await handles.put("f2", other.handle);
    const opening = service.open({ type: "excel", fileId: "f2", name: "x" });
    const late = service.write(add("Late"));
    await opening;
    expect(await late).toMatchObject({ status: "failed" });
    for (const d of [disk, other])
      expect((await readXlsx(d.bytes)).tables.main).toHaveLength(4);
  });

  it("another computer that never opened the file is told so, and changes nothing", async () => {
    await opened();
    const elsewhere = excelService({}).service;
    expect(await elsewhere.load()).toMatchObject({
      error: { code: "FileNotHere" },
      source: { id: "f1" },
    });
    expect(await elsewhere.write(add("x"))).toMatchObject({
      status: "failed",
      error: { code: "FileNotHere" },
    });
  });

  it("opening the same file there keeps the synced id, so the first computer goes on", async () => {
    const { disk } = await opened();
    const { service, handles } = excelService({ mine: disk });
    const snap = await service.open({
      type: "excel",
      fileId: "mine",
      name: disk.name,
    });
    expect(snap.source?.id).toBe("f1");
    expect(handles.ids()).toEqual(["f1"]);
  });

  it("disconnect forgets the file and leaves it as it is", async () => {
    const { disk, service, handles } = await opened();
    const before = disk.bytes;
    await service.disconnect();
    expect(handles.ids()).toEqual([]);
    expect(disk.bytes).toBe(before);
    expect(await fakeBrowser.storage.sync.get("sh:backend")).toEqual({});
  });

  it("a refused file leaves the current tracker connected", async () => {
    const { service, handles } = await opened();
    const junk = new FakeDisk(new TextEncoder().encode("junk"), "junk.xlsx");
    await handles.put("f2", junk.handle);
    await expect(
      service.open({ type: "excel", fileId: "f2", name: "junk.xlsx" }),
    ).rejects.toMatchObject({ code: "FileUnreadable" });
    expect((await service.load()).source?.id).toBe("f1");
    expect(junk.writes).toBe(0);
  });
});

describe("the stored copy", () => {
  const error = (code: TrackerErrorCode, message = "m"): TrackerErrorInfo => ({
    code,
    message,
  });
  const handle = (stamp?: () => Promise<string>): BackendHandle =>
    ({
      kind: "excel",
      config: { type: "excel", id: "f1" },
      source: { id: "f1", name: "Jobs.xlsx" },
      backend: stamp ? { stamp } : {},
      direct: true,
    }) as unknown as BackendHandle;
  const copy = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot => ({
    backend: "excel",
    source: { id: "f1", name: "Jobs.xlsx" },
    schema: null,
    rows: [],
    unknownLabels: [],
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    readOnly: false,
    ...over,
  });

  it("needs a stamp to stand in for the file", async () => {
    expect(await storedCopy(handle(), copy())).toBeNull();
    expect(
      await storedCopy(
        handle(async () => "a"),
        null,
      ),
    ).toBeNull();
  });

  it("only a failure about the contents names a version", () => {
    const e = new TrackerError("FileUnreadable");
    expect(stampOnFailure(e)).toEqual({});
    e.fileStamp = "a";
    expect(stampOnFailure(e)).toEqual({ fileStamp: "a" });
    expect(stampOnFailure(new Error("gone"))).toEqual({});
  });

  it("the same failure is the same code and text about the same file", () => {
    const failed = copy({ stale: true, error: error("FileAccess") });
    expect(sameFailure(failed, failed)).toBe(true);
    expect(sameFailure(null, failed)).toBe(false);
    expect(sameFailure(copy(), failed)).toBe(false);
    expect(
      sameFailure(failed, { ...failed, error: error("FileAccess", "other") }),
    ).toBe(false);
    expect(
      sameFailure(failed, { ...failed, source: { id: "f2", name: "" } }),
    ).toBe(false);
  });

  it.each([
    ["Conflict", false],
    ["Duplicate", false],
    ["FileProblem", true],
    ["FileUnsupported", true],
    ["FileAccess", true],
    ["FileNotHere", true],
  ] as const)("a save refused with %s is about the file: %s", (code, want) => {
    expect(refusedByFile(error(code))).toBe(want);
  });

  it("a refused save keeps the stamp of the version its rows are from", () => {
    const h = handle(async () => "newer");
    const e = error("FileProblem");
    expect(failedSave(h, copy({ fileStamp: "a" }), e)).toMatchObject({
      stale: true,
      error: e,
      fileStamp: "a",
    });
    expect(failedSave(h, copy(), e)).not.toHaveProperty("fileStamp");
  });
});
