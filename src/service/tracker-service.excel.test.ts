import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { FakeFile } from "@@/test/fakes/excel/fake-file";
import { FakeHandles } from "@@/test/fakes/excel/handle-store";
import {
  JOBS,
  bookOfTables,
  trackerBook,
} from "@@/test/fakes/excel/tracker-book";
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

const LOCKED = { code: "FileProblem", file: { reason: "locked" } };
const note = (Notes: string, ref = acme) => ({
  type: "updateCells" as const,
  ref,
  changes: { Notes },
  expected: {},
});
const notes = async () =>
  (await saved()).rows.find((r) => r.company === "Acme")?.notes;

describe("writes to an Excel tracker", () => {
  it("ten at once end in their order", async () => {
    const f = file();
    const { service } = await setup({ a: f });
    await service.load();
    const outcomes = await Promise.all(
      Array.from({ length: 10 }, (_, i) => service.write(note(`note ${i}`))),
    );
    expect(outcomes.map((o) => o.status)).toEqual(Array(10).fill("done"));
    expect(await notes()).toBe("note 9");
    expect(f.saves).toBe(11); // the first load tidied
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

describe("a change waits while the file cannot be used", () => {
  const lock = (f: FakeFile) =>
    f.fail("createWritable", "NoModificationAllowedError");
  /** A tracker with one change that met a locked file. */
  async function waiting(files: Record<string, FakeFile> = {}) {
    const f = file();
    const t = await setup({ a: f, ...files });
    await t.service.load();
    lock(f);
    const outcome = await t.service.write(note("later"));
    return { ...t, f, outcome };
  }

  it("is shown with the reason and the last copy, and saved when the lock ends", async () => {
    const { service, f, outcome } = await waiting();
    expect(outcome).toMatchObject({ status: "queued", error: LOCKED });
    const shown = await saved();
    expect(shown).toMatchObject({
      stale: true,
      error: LOCKED,
      pendingWrites: 1,
      waitingWrites: 1,
      pending: [{ held: true }],
    });
    expect(shown.rows).toHaveLength(4);
    await service.poll();
    expect(await saved()).toMatchObject({ error: LOCKED, pendingWrites: 1 });
    f.heal();
    await service.poll();
    expect(await saved()).toMatchObject({ stale: false, pendingWrites: 0 });
    expect(await notes()).toBe("later");
  });

  it("is kept while the file has no Company column, and saved once it is right again", async () => {
    const { service, f } = await waiting();
    const good = f.bytes;
    f.heal();
    f.change(
      bookOfTables({
        main: [
          ["Firm", "Title"],
          ["Acme", "a"],
        ],
      }),
    );
    await service.poll();
    expect(await saved()).toMatchObject({
      error: { code: "FileProblem", file: { reason: "notTracker" } },
      pendingWrites: 1,
    });
    f.change(good);
    await service.poll();
    expect(await saved()).toMatchObject({ stale: false, pendingWrites: 0 });
    expect(await notes()).toBe("later");
  });

  it("a page that opens meanwhile keeps the notice, and the poll still saves", async () => {
    const { service, f } = await waiting();
    // As the worker answers `tracker.load` and `tracker.refresh`.
    for (const maxAgeMs of [30_000, 0]) {
      await service.retry();
      const s = await service.load({ maxAgeMs, live: true });
      expect(s).toMatchObject({ error: LOCKED, pendingWrites: 1 });
    }
    f.heal();
    await service.poll();
    expect(await notes()).toBe("later");
  });

  it("a cancelled change takes the notice away", async () => {
    const { service, outcome, f } = await waiting();
    await service.cancelPending({ id: must((outcome as { id?: string }).id) });
    f.heal();
    await service.poll();
    expect(await saved()).toMatchObject({ stale: false, pendingWrites: 0 });
    expect(await notes()).not.toBe("later");
  });

  it("survives a restart of the worker, and tries are not counted", async () => {
    const { f } = await waiting();
    for (let i = 0; i < 25; i++) {
      const { service } = await setup({ a: f });
      await service.retry();
      expect(await saved()).toMatchObject({ error: LOCKED, pendingWrites: 1 });
    }
    f.heal();
    const { service } = await setup({ a: f });
    await service.poll();
    expect(await notes()).toBe("later");
  });

  it("ends after 7 days, and is counted", async () => {
    const { service, wait } = await waiting();
    wait(7 * 86_400_000 + 1);
    await service.retry();
    expect(await saved()).toMatchObject({ pendingWrites: 0, droppedWrites: 1 });
  });

  it("access withdrawn: the changes run in order once Chrome allows again", async () => {
    const f = file();
    const { service } = await setup({ a: f });
    await service.load();
    f.permission = "prompt";
    const gone = { key: rowKey("Nobody", "x"), rowNumber: 9 };
    const [first, second] = await Promise.all([
      service.write(note("x", gone)),
      service.write(note("second")),
    ]);
    expect([first, second].map((o) => o?.status)).toEqual(["queued", "queued"]);
    expect(await saved()).toMatchObject({
      error: { code: "FileAccess" },
      pendingWrites: 2,
    });
    f.permission = "granted";
    await service.poll();
    expect(await saved()).toMatchObject({
      stale: false,
      pendingWrites: 0,
      failed: [{ error: { code: "RowNotFound" } }],
    });
    expect(await notes()).toBe("second");
  });

  it("access withdrawn: a Remove spares a detail that has another value by then", async () => {
    const book = (value: string) =>
      bookOfTables({
        main: [
          ["Company", "Title"],
          ["Acme", "Engineer"],
        ],
        details: [
          ["Name", "Value"],
          ["GitHub", value],
        ],
      });
    const f = new FakeFile(book("gh"), "jobs.xlsx");
    const { service } = await setup({ a: f });
    await service.load();
    f.permission = "prompt";
    await service.write({
      type: "changeDetail",
      change: { kind: "remove", name: "GitHub", seen: "gh" },
    });
    f.change(book("theirs"));
    f.permission = "granted";
    await service.poll();
    expect(await saved()).toMatchObject({
      pendingWrites: 0,
      details: [{ name: "GitHub", value: "theirs" }],
      failed: [
        {
          error: {
            message: "“GitHub” has another value now, so it was not removed.",
          },
        },
      ],
    });
  });

  const pick = (service: TrackerService, fileId: string, name: string) =>
    service.open({ type: "excel", fileId, name });

  it("the same file picked again saves them", async () => {
    const { service, f, handles } = await waiting();
    f.heal();
    handles.map.set("b", f);
    const s = await pick(service, "b", "jobs.xlsx");
    expect(s).toMatchObject({ source: { id: "a" }, pendingWrites: 0 });
    expect(await notes()).toBe("later");
  });

  it("another file asks first, and then never gets them", async () => {
    const other = file();
    const { service, f } = await waiting({ b: other });
    const before = other.bytes;
    await expect(pick(service, "b", "other.xlsx")).rejects.toMatchObject({
      code: "PendingWrites",
    });
    expect(other.bytes).toBe(before);
    f.heal();
    await service.open({
      type: "excel",
      fileId: "b",
      name: "other.xlsx",
      discardPending: true,
    });
    expect(await notes()).not.toBe("later");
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
