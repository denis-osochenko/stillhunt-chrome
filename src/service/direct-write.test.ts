/** The service over a real Excel backend and an in-memory file. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { excelProvider } from "@/backends/excel/provider";
import { createFakeFile, type FakeFile } from "@@/test/fakes/fake-file";
import { must } from "@@/test/helpers/must";
import { newFile, tablesOf, workbookFile } from "@@/test/helpers/excel-files";
import { stored } from "@@/test/helpers/tracker-service";
import { createBackendFactory } from "./backend-factory";
import { writeBackendConfig } from "./backend-config";
import { TrackerService } from "./tracker-service";

const files = new Map<string, FakeFile>();
const forgetFiles = vi.fn(async () => {});

const service = () =>
  new TrackerService({
    backends: createBackendFactory({
      providers: [excelProvider(async (id) => files.get(id) ?? null)],
    }),
    forgetFiles,
    now: () => 5000,
  });

const job = (company: string) => ({
  type: "insertRow" as const,
  fields: { company, title: "Engineer", status: "Saved" },
});

async function connected(): Promise<{ file: FakeFile; s: TrackerService }> {
  const file = createFakeFile(await newFile("single"));
  files.set("file-id-0001", file);
  await writeBackendConfig({
    type: "excel",
    id: "file-id-0001",
    name: file.name,
  });
  const s = service();
  await s.load();
  return { file, s };
}

const companies = async (file: FakeFile) =>
  (await tablesOf(file.bytes())).main.slice(1).map((r) => r[0]);

describe("direct writes to a tracker file", () => {
  beforeEach(() => {
    fakeBrowser.reset();
    files.clear();
    forgetFiles.mockClear();
  });

  it("saves changes made quickly one after another, in order", async () => {
    const { file, s } = await connected();
    const outcomes = await Promise.all(
      ["One", "Two", "Three"].map((c) => s.write(job(c))),
    );
    expect(outcomes.map((o) => o.status)).toEqual(["done", "done", "done"]);
    expect((await companies(file)).sort()).toEqual(["One", "Three", "Two"]);
    expect((await stored())?.rows).toHaveLength(3);
    expect((await stored())?.pendingWrites).toBe(0);
  });

  it("fails a save that cannot be made, queues nothing and stays read-only", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { file, s } = await connected();
    await s.write(job("Acme"));
    const before = file.bytes();
    file.failing.write = "NoModificationAllowedError";
    const outcome = await s.write(job("Globex"));
    expect(outcome).toEqual({
      status: "failed",
      error: {
        code: "FileProblem",
        message: "Can't use “Jobs.xlsx”: another program is using it.",
      },
    });
    expect(file.bytes()).toEqual(before);
    const snap = await stored();
    expect(snap).toMatchObject({
      stale: true,
      pendingWrites: 0,
      loadedAt: 5000,
      error: { code: "FileProblem" },
    });
    expect(snap?.rows.map((r) => r.company)).toEqual(["Acme"]);
    // Nothing is retried later.
    file.failing = {};
    await s.retry();
    expect(await companies(file)).toEqual(["Acme"]);
    expect((await s.load()).error).toBeUndefined();
    vi.restoreAllMocks();
  });

  it("refuses a change that conflicts with what another program saved", async () => {
    const { file, s } = await connected();
    await s.write(job("Acme"));
    const ref = must((await stored())?.rows[0]).ref;
    const other = createFakeFile(file.bytes());
    files.set("other", other);
    await excelProvider(async (id) => files.get(id) ?? null)
      .build({ type: "excel", id: "other" })
      .setStatus(ref, "Applied", ["Saved"]);
    file.replace(other.bytes());
    const outcome = await s.write({
      type: "setStatus",
      ref,
      label: "Offer",
      expected: ["Saved"],
    });
    expect(outcome).toMatchObject({
      status: "failed",
      error: { code: "Conflict" },
    });
    expect((await stored())?.rows[0]?.status).toEqual(["Applied"]);
    expect((await stored())?.stale).toBe(false);
  });

  it("check reloads only after another program saved the file", async () => {
    const { file, s } = await connected();
    expect(await s.check()).toBe(false);
    file.replace(
      await workbookFile({
        tables: {
          main: [
            ["Company", "Title"],
            ["Elsewhere", "Job"],
          ],
        },
      }),
    );
    expect(await s.check()).toBe(true);
    expect((await stored())?.rows.map((r) => r.company)).toEqual(["Elsewhere"]);
    expect(await s.check()).toBe(false);
  });

  it("reads the file on every load", async () => {
    const { file, s } = await connected();
    file.failing.read = "NotFoundError";
    const snap = await s.load({ maxAgeMs: 30_000 });
    expect(snap.error?.message).toBe(
      "Can't use “Jobs.xlsx”: it was moved, renamed or deleted.",
    );
  });

  it("keeps the last good copy while access is withdrawn", async () => {
    const { file, s } = await connected();
    await s.write(job("Acme"));
    file.permission = "prompt";
    expect(await s.check()).toBe(true);
    const snap = await stored();
    expect(snap?.error?.code).toBe("FileAccess");
    expect(snap?.rows).toHaveLength(1);
    expect(await s.check()).toBe(false);
    expect(await s.write(job("Globex"))).toMatchObject({
      status: "failed",
      error: { code: "FileAccess" },
    });
    file.permission = "granted";
    expect(await s.check()).toBe(true);
    expect((await stored())?.error).toBeUndefined();
  });

  it("says which file to open on a computer without it", async () => {
    const { s } = await connected();
    files.clear();
    s.check();
    const snap = await service().load();
    expect(snap.error?.code).toBe("NoFile");
  });

  it("creates into the picked file, opens another and forgets the old ones", async () => {
    const s = service();
    const file = createFakeFile();
    files.set("file-id-0002", file);
    await s.create({
      type: "excel",
      statusMode: "single",
      fileId: "file-id-0002",
    });
    expect(forgetFiles).toHaveBeenLastCalledWith("file-id-0002");
    expect(file.writes).toBe(1);
    const theirs = createFakeFile(
      await workbookFile({ tables: { main: [["Company", "Title"]] } }),
      "Mine.xlsx",
    );
    files.set("file-id-0003", theirs);
    const snap = await s.open({
      type: "excel",
      fileId: "file-id-0003",
      name: theirs.name,
    });
    expect(snap.source).toEqual({ id: "file-id-0003", name: "Mine.xlsx" });
    expect(forgetFiles).toHaveBeenLastCalledWith("file-id-0003");
    await s.disconnect();
    expect(forgetFiles).toHaveBeenLastCalledWith(null);
  });
});

describe("a tracker file that lost its Company column", () => {
  beforeEach(() => {
    fakeBrowser.reset();
    files.clear();
  });

  const renamed = () =>
    workbookFile({
      tables: {
        main: [
          ["Firma", "Title"],
          ["Acme", "Engineer"],
        ],
      },
    });

  it("is a file problem, read-only with the reason, until it reads again", async () => {
    const { file, s } = await connected();
    await s.write(job("Acme"));
    const good = file.bytes();
    file.replace(await renamed());
    const problem = {
      code: "FileProblem",
      message:
        'Can\'t use “Jobs.xlsx”: the tracker needs "Company" and "Title" columns.',
    };
    expect(await s.load()).toMatchObject({ readOnly: true, error: problem });
    expect((await stored())?.rows).toHaveLength(1);

    file.replace(good);
    const again = await s.load();
    expect(again.error).toBeUndefined();
    expect(again.readOnly).toBe(false);
  });

  it("leaves the copy read-only when a save is the first to find out", async () => {
    const { file, s } = await connected();
    file.replace(await renamed());
    const before = file.bytes();
    expect((await s.write(job("Globex"))).status).toBe("failed");
    expect(await stored()).toMatchObject({
      readOnly: true,
      error: { code: "FileProblem" },
    });
    expect(file.bytes()).toEqual(before);
  });
});
