import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { FakeFile } from "@@/test/fakes/excel/fake-file";
import { FakeHandles } from "@@/test/fakes/excel/handle-store";
import { JOBS, trackerBook } from "@@/test/fakes/excel/tracker-book";
import { must } from "@@/test/helpers/must";
import { stored } from "@@/test/helpers/tracker-service";
import { excelProvider } from "@/backends/excel/provider";
import { MemoryBackend } from "@/backends/memory";
import type { BackendConfig, BackendProvider } from "@/backends/types";
import { rowKey } from "@/tracker/keys";
import { createBackendFactory } from "./backend-factory";
import { readBackendConfig, writeBackendConfig } from "./backend-config";
import { TrackerService } from "./tracker-service";

const EXCEL: BackendConfig = { type: "excel", id: "a", name: "jobs.xlsx" };
const SHEET: BackendConfig = { type: "google-sheets", id: "s", name: "S" };
const acme = { key: rowKey("Acme", "Engineer"), rowNumber: 3 };
const file = (jobs = JOBS) => new FakeFile(trackerBook({ jobs }), "jobs.xlsx");

/** A service over real Excel files in memory, and a Sheets tracker in memory. */
async function setup(
  files: Record<string, FakeFile> = { a: file() },
  config: BackendConfig | null = EXCEL,
) {
  const handles = new FakeHandles(files);
  const sheets: BackendProvider = {
    type: "google-sheets",
    build: () => new MemoryBackend(),
    create: async () => SHEET,
    inspect: () => Promise.reject(new Error("not used")),
  };
  let now = 1000;
  await writeBackendConfig(config);
  const service = new TrackerService({
    backends: createBackendFactory({
      providers: [
        sheets,
        excelProvider({ handles, sleep: async () => undefined }),
      ],
    }),
    now: () => now,
  });
  return {
    service,
    handles,
    wait: (ms: number) => {
      now += ms;
    },
  };
}
const saved = async () => must(await stored());
const companies = async () => (await saved()).rows.map((r) => r.company);

beforeEach(() => {
  fakeBrowser.reset();
});

describe("writes to an Excel tracker", () => {
  it("ten at once end in their order, and none is ever queued", async () => {
    const f = file();
    const { service } = await setup({ a: f });
    await service.load();
    const queue = vi.spyOn(fakeBrowser.storage.local, "set");
    const texts = Array.from({ length: 10 }, (_, i) => `note ${i}`);
    const outcomes = await Promise.all(
      texts.map((Notes) =>
        service.write({
          type: "updateCells",
          ref: acme,
          changes: { Notes },
          expected: {},
        }),
      ),
    );
    expect(outcomes.map((o) => o.status)).toEqual(texts.map(() => "done"));
    const row = (await saved()).rows.find((r) => r.company === "Acme");
    expect(row?.notes).toBe("note 9");
    expect(f.saves).toBe(11); // the first load tidied
    const names = queue.mock.calls.flatMap(([v]) => Object.keys(v));
    expect(names).not.toContain("sh:queue");
    expect(names).not.toContain("sh:failed");
    queue.mockRestore();
  });

  it("answers with the row and publishes the new rows", async () => {
    const { service } = await setup();
    expect(
      await service.write({
        type: "insertRow",
        fields: { company: "New", title: "x", updatedOn: "2027-01-01" },
      }),
    ).toMatchObject({ status: "done", result: { rowNumber: 6 } });
    expect(await companies()).toContain("New");
    expect((await saved()).pendingWrites).toBe(0);
  });

  it("a failed save shows its reason with the last copy until something reads", async () => {
    const f = file();
    const { service } = await setup({ a: f });
    await service.load();
    f.fail("createWritable", "NoModificationAllowedError");
    const outcome = await service.write({
      type: "setStatus",
      ref: acme,
      label: "Offer",
      expected: ["Applied"],
    });
    const problem = { code: "FileProblem", file: { reason: "locked" } };
    expect(outcome).toMatchObject({ status: "failed", error: problem });
    const shown = await saved();
    expect(shown).toMatchObject({ stale: true, error: problem });
    expect(shown.rows).toHaveLength(4);
    // While the file is locked, the poll keeps the notice.
    await service.poll();
    expect((await saved()).error).toMatchObject(problem);
    f.heal();
    await service.poll();
    expect((await saved()).error).toBeUndefined();
    expect(f.saves).toBe(1); // only the tidying of the first load
  });

  it("a conflict brings the rows of the file", async () => {
    const f = file();
    const { service } = await setup({ a: f });
    await service.load();
    f.change(
      trackerBook({ jobs: JOBS.map(([c, t, , d]) => [c, t, "Offer", d]) }),
    );
    expect(
      await service.write({
        type: "setStatus",
        ref: acme,
        label: "Rejected",
        expected: ["Applied"],
      }),
    ).toMatchObject({ status: "failed", error: { code: "Conflict" } });
    expect((await saved()).rows.every((r) => r.status[0] === "Offer")).toBe(
      true,
    );
  });
});

describe("reads of an Excel tracker", () => {
  it("a page reads the file, a job site takes a fresh copy", async () => {
    const f = file();
    const { service, wait } = await setup({ a: f });
    await service.load({ maxAgeMs: 30_000, live: true });
    f.change(trackerBook({ jobs: JOBS.slice(0, 1) }));
    wait(1000);
    const copy = await service.load({ maxAgeMs: 30_000 });
    expect(copy.rows).toHaveLength(4);
    const page = await service.load({ maxAgeMs: 30_000, live: true });
    expect(page.rows).toHaveLength(1);
  });

  it("a page does not share a load that may answer from the copy", async () => {
    const f = file();
    const { service } = await setup({ a: f });
    await service.load();
    f.change(trackerBook({ jobs: JOBS.slice(0, 1) }));
    const [site, page] = await Promise.all([
      service.load({ maxAgeMs: 30_000 }),
      service.load({ maxAgeMs: 30_000, live: true }),
    ]);
    expect([site.rows.length, page.rows.length]).toEqual([4, 1]);
  });

  it("the poll reads only a changed file, and one at a time", async () => {
    const f = file();
    const { service } = await setup({ a: f });
    await service.load();
    const read = vi.spyOn(f, "getFile");
    await Promise.all([service.poll(), service.poll(), service.poll()]);
    expect(read).toHaveBeenCalledTimes(1); // time and size, once
    f.change(trackerBook({ jobs: JOBS.slice(0, 2) }));
    await service.poll();
    expect(await companies()).toHaveLength(2);

    f.permission = "prompt";
    await service.poll();
    expect(await saved()).toMatchObject({
      error: { code: "FileAccess" },
      stale: true,
    });
    f.permission = "granted";
    await service.poll();
    expect((await saved()).error).toBeUndefined();
  });

  it("the poll does nothing for Google Sheets or without a tracker", async () => {
    for (const config of [SHEET, null]) {
      const { service } = await setup({}, config);
      await service.poll();
      expect(await stored()).toBeUndefined();
    }
  });

  it("a tracker of another computer", async () => {
    const { service } = await setup({});
    expect(await service.load()).toMatchObject({
      error: { code: "FileNotHere" },
      rows: [],
      source: { name: "jobs.xlsx" },
    });
  });
});

describe("connecting an Excel file", () => {
  const open = (fileId: string, name = "jobs.xlsx") => ({
    type: "excel" as const,
    fileId,
    name,
  });

  it("creates in the picked file and drops the handles of the others", async () => {
    const { service, handles } = await setup(
      { old: file(), b: new FakeFile(new Uint8Array(), "New.xlsx") },
      { ...EXCEL, id: "old" },
    );
    const { snapshot } = await service.create({
      type: "excel",
      statusMode: "history",
      fileId: "b",
    });
    expect(snapshot).toMatchObject({
      backend: "excel",
      source: { id: "b", name: "New.xlsx" },
      stale: false,
    });
    expect([...handles.map.keys()]).toEqual(["b"]);
  });

  it("a file of another name is a switch", async () => {
    const { service, handles } = await setup({ a: file(), b: file() });
    await service.open(open("b", "other.xlsx"));
    expect((await readBackendConfig())?.id).toBe("b");
    expect([...handles.map.keys()]).toEqual(["b"]);
  });

  it("the same name is a switch too while the current file works", async () => {
    const { service } = await setup({ a: file(), b: file() });
    await service.load();
    await service.open(open("b"));
    expect((await readBackendConfig())?.id).toBe("b");
  });

  it.each<[string, Record<string, FakeFile>, boolean]>([
    ["has no file here", { b: file() }, true],
    ["was never looked at", { b: file() }, false],
    ["has a file with a problem", { a: new FakeFile(null), b: file() }, true],
  ])("the same name joins a tracker that %s", async (_, files, loaded) => {
    const { service, handles } = await setup(files);
    if (loaded) await service.load();
    const snapshot = await service.open(open("b"));
    expect(snapshot).toMatchObject({ source: { id: "a" }, stale: false });
    expect((await readBackendConfig())?.id).toBe("a");
    expect([...handles.map.entries()]).toEqual([["a", files.b]]);
  });

  describe("picking a file again", () => {
    async function connected(files: Record<string, FakeFile>) {
      const t = await setup(files);
      await t.service.load();
      return t;
    }
    const pickedId = async (service: TrackerService) => {
      await service.open(open("b"));
      return (await readBackendConfig())?.id;
    };

    it("the same file keeps the id while it works", async () => {
      const f = file();
      const { service } = await connected({ a: f, b: f });
      expect(await pickedId(service)).toBe("a");
    });

    it("the same file keeps the id when its access was withdrawn", async () => {
      const f = file();
      const { service } = await connected({ a: f, b: f });
      f.permission = "prompt";
      await service.load();
      expect((await saved()).error?.code).toBe("FileAccess");
      f.permission = "granted"; // by the pick
      expect(await pickedId(service)).toBe("a");
    });

    it("without a way to compare, withdrawn access joins by name", async () => {
      const a = file();
      const b = file();
      Object.assign(a, { isSameEntry: undefined });
      const { service } = await connected({ a, b });
      a.permission = "prompt";
      await service.load();
      expect(await pickedId(service)).toBe("a");
    });

    it.each<[string, (a: FakeFile) => void]>([
      ["lost its access", (a) => (a.permission = "prompt")],
      ["is damaged", (a) => a.change(new Uint8Array([1]))],
    ])(
      "another file of the same name is a switch when the current one %s",
      async (_, spoil) => {
        const a = file();
        const { service } = await connected({ a, b: file() });
        spoil(a);
        await service.load();
        expect(await pickedId(service)).toBe("b");
      },
    );
  });

  it("a failed open or create leaves the tracker and its file", async () => {
    const broken = new FakeFile(new Uint8Array([1, 2]));
    const { service, handles } = await setup({ a: file(), b: broken });
    await expect(service.open(open("b"))).rejects.toMatchObject({
      file: { reason: "unreadable" },
    });
    broken.fail("createWritable", "NotAllowedError");
    await expect(
      service.create({ type: "excel", statusMode: "single", fileId: "b" }),
    ).rejects.toMatchObject({ file: { reason: "notWritable" } });
    expect(await readBackendConfig()).toEqual(EXCEL);
    expect(handles.map.has("a")).toBe(true);
    expect((await service.load()).rows).toHaveLength(4);
  });

  it("adds missing columns on opening", async () => {
    const plain = new FakeFile(
      trackerBook({
        main: {
          rows: [
            ["Company", "Title"],
            ["A", "x"],
          ],
        },
        without: ["Statuses", "Categories", "Settings"],
      }),
    );
    const { service } = await setup({ b: plain }, null);
    const preview = await service.inspect({ type: "excel", fileId: "b" });
    expect([preview.missingColumns.length, plain.saves]).toEqual([6, 0]);
    const snapshot = await service.open(open("b"));
    expect(snapshot.schema?.columns).toMatchObject({ Status: 3 });
    expect(plain.saves).toBe(1);
  });

  it("disconnecting drops every handle", async () => {
    const { service, handles } = await setup();
    await service.disconnect();
    expect(handles.map.size).toBe(0);
  });

  it("switching to Google Sheets drops them too", async () => {
    const { service, handles } = await setup();
    await service.create({ type: "google-sheets", statusMode: "single" });
    expect(handles.map.size).toBe(0);
  });
});
