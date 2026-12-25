// The service over real Excel and Google providers, a fake file and a Google
// client that only records what is asked of it (excel HLD §6, §8, §9).
import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { excelFileProvider } from "@/backends/excel-file/provider";
import { googleSheetsProvider } from "@/backends/google-sheets/provider";
import type { SheetsClient } from "@/backends/google-sheets/client";
import { rowKey } from "@/tracker/keys";
import { FakeFileHandle } from "@@/test/fakes/excel/file-handle";
import { FakeExcelFiles } from "@@/test/fakes/excel/files";
import { stored } from "@@/test/helpers/tracker-service";
import { createBackendFactory } from "./backend-factory";
import { TrackerService } from "./tracker-service";

const googleCalls: string[] = [];
const google = new Proxy(
  {},
  {
    get: (_, name) => () => {
      googleCalls.push(String(name));
      return Promise.reject(new Error("Google was called"));
    },
  },
) as SheetsClient;

let files: FakeExcelFiles;
let service: TrackerService;

async function connect(name = "Jobs.xlsx") {
  const file = new FakeFileHandle(name);
  files.pick("id-1", file);
  await service.create({
    type: "excel-file",
    fileId: "id-1",
    statusMode: "single",
  });
  return file;
}
const add = (company: string) =>
  service.write({ type: "insertRow", fields: { company, title: "Dev" } });
const companies = async () => (await stored())?.rows.map((r) => r.company);
const config = async () =>
  (await fakeBrowser.storage.sync.get("sh:backend"))["sh:backend"];
const queued = async () =>
  (await fakeBrowser.storage.local.get("sh:queue"))["sh:queue"];
const open = (fileId: string, name: string) =>
  service.open({ type: "excel-file", fileId, name });

beforeEach(() => {
  fakeBrowser.reset();
  googleCalls.length = 0;
  files = new FakeExcelFiles();
  service = new TrackerService({
    backends: createBackendFactory({
      providers: [excelFileProvider(files), googleSheetsProvider(google)],
    }),
    now: () => 1000,
  });
});

describe("an Excel tracker in the service", () => {
  it("is in the file when a write answers done, and nothing is queued", async () => {
    const file = await connect();
    const saves = file.writables.closed;
    await expect(add("Acme")).resolves.toMatchObject({ status: "done" });
    expect(file.writables.closed).toBe(saves + 1);
    expect(await companies()).toEqual(["Acme"]);
    expect(await queued()).toBeUndefined();
    expect((await stored())?.fileStamp).toBe(
      `${file.lastModified}:${file.bytes.length}`,
    );
  });

  it("saves writes made at once one after another, losing none", async () => {
    await connect();
    const names = ["A", "B", "C", "D", "E"];
    const out = await Promise.all(names.map(add));
    expect(out.map((o) => o.status)).toEqual(names.map(() => "done"));
    expect((await companies())?.sort()).toEqual(names);
  });

  it("reads the file on every load, whatever the age of the copy", async () => {
    const file = await connect();
    await add("Acme");
    file.calls.length = 0;
    await service.load({ maxAgeMs: 60_000 });
    expect(file.calls).toContain("getFile");
  });

  it("keeps the rows and says why when the access is gone", async () => {
    const file = await connect();
    await add("Acme");
    const bytes = file.bytes;
    file.permission = "prompt";
    file.calls.length = 0;
    await expect(add("Beta")).resolves.toMatchObject({
      status: "failed",
      error: { code: "FileAccess" },
    });
    expect(file.bytes).toBe(bytes);
    // one look at the permission: the write's own, with no load after it
    expect(file.calls.filter((c) => c.startsWith("queryPermission"))).toEqual([
      "queryPermission:readwrite",
    ]);
    const snap = await stored();
    expect(snap?.error?.code).toBe("FileAccess");
    expect(snap?.rows.map((r) => r.company)).toEqual(["Acme"]);
    expect(snap?.fileStamp).toBeDefined();
    expect(await queued()).toBeUndefined();

    file.permission = "granted";
    await service.load();
    expect((await stored())?.error).toBeUndefined();
  });

  it("reports a save the system refused and leaves the file", async () => {
    const file = await connect();
    const bytes = file.bytes;
    file.fail("close", "NoModificationAllowedError");
    await expect(add("Acme")).resolves.toMatchObject({
      status: "failed",
      error: { code: "FileProblem" },
    });
    expect(file.bytes).toBe(bytes);
    expect(file.writables.aborted).toBe(1);
    expect((await stored())?.error?.code).toBe("FileProblem");
  });

  it("loads again after a failure that is not the file's", async () => {
    await connect();
    const out = await service.write({
      type: "setStatus",
      ref: { key: rowKey("No", "Row"), rowNumber: 2 },
      label: "Applied",
      expected: [],
    });
    expect(out).toMatchObject({ status: "failed" });
    expect((await stored())?.error).toBeUndefined();
  });

  it("never shows the file's name in the copy for job sites", async () => {
    const file = await connect("secret plans.xlsx");
    file.change(new TextEncoder().encode("not a workbook"));
    await service.load();
    const { "sh:page": page } =
      await fakeBrowser.storage.session.get("sh:page");
    expect(page).toMatchObject({ error: { code: "FileProblem" } });
    expect(JSON.stringify(page)).not.toContain("secret plans");
  });

  it("keeps the id when another computer's file is opened by the same name", async () => {
    await connect();
    const synced = await config();
    files.handles.clear(); // this is the other computer
    await service.load();
    expect((await stored())?.error?.code).toBe("FileNotHere");

    const copy = new FakeFileHandle("Jobs.xlsx");
    files.pick("id-2", copy);
    await copy.createWritable().then(async (w) => {
      const first = new FakeExcelFiles();
      const other = new FakeFileHandle("Jobs.xlsx");
      first.pick("x", other);
      await excelFileProvider(first).create({
        title: "T",
        statusMode: "single",
        fileId: "x",
      });
      await w.write(other.bytes as Uint8Array<ArrayBuffer>);
      await w.close();
    });
    await open("id-2", "Jobs.xlsx");
    expect(await config()).toEqual(synced);
    expect([...files.handles]).toEqual([["id-1", copy]]);
    expect((await stored())?.error).toBeUndefined();
  });

  it("takes a new id for another file and forgets the old handle", async () => {
    const file = await connect();
    const other = new FakeFileHandle("Other.xlsx", file.bytes);
    files.pick("id-2", other);
    await open("id-2", "Other.xlsx");
    expect(await config()).toMatchObject({
      sheetId: "id-2",
      sheetName: "Other.xlsx",
    });
    expect([...files.handles.keys()]).toEqual(["id-2"]);
  });

  it("keeps the current handle when the pick cannot be opened", async () => {
    await connect();
    files.pick("id-2", new FakeFileHandle("notes.xlsx"));
    await expect(open("id-2", "notes.xlsx")).rejects.toMatchObject({
      code: "FileProblem",
    });
    expect(files.handles.has("id-1")).toBe(true);
    expect(await config()).toMatchObject({ sheetId: "id-1" });
  });

  it("follows a choice of tracker made elsewhere", async () => {
    const file = await connect();
    await add("Acme");
    file.calls.length = 0;
    await service.configChanged(); // our own choice: no second load
    expect(file.calls).toEqual([]);

    await fakeBrowser.storage.sync.set({
      "sh:backend": {
        type: "excel-file",
        sheetId: "elsewhere",
        sheetName: "n.xlsx",
      },
    });
    await service.configChanged();
    expect((await stored())?.error?.code).toBe("FileNotHere");
    expect(await companies()).toEqual([]);

    await fakeBrowser.storage.sync.remove("sh:backend");
    await service.configChanged();
    expect((await stored())?.error?.code).toBe("NotConfigured");
  });

  it("forgets the handle on disconnect", async () => {
    await connect();
    await service.disconnect();
    expect(files.handles.size).toBe(0);
  });

  it("asks Google for nothing over its whole life", async () => {
    await connect();
    await add("Acme");
    await service.load();
    await service.retry();
    await service.inspect({ type: "excel-file", fileId: "id-1" });
    await service.reconnect();
    await service.write({ type: "setSetting", key: "freshHours", value: "24" });
    await service.disconnect();
    expect(googleCalls).toEqual([]);
  });
});
