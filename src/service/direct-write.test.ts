import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { rowKey } from "@/tracker/keys";
import { baseTables } from "@@/test/contracts/backend/harness";
import { readTables, trackerXlsx } from "@@/test/helpers/excel-backend";
import { FakeFile } from "@@/test/helpers/file-handle";
import { must } from "@@/test/helpers/must";
import { partText } from "@@/test/helpers/xlsx";
import { excelFileProvider } from "@/backends/excel/provider";
import { createBackendFactory } from "./backend-factory";
import { readBackendConfig } from "./backend-config";
import { TrackerService } from "./tracker-service";

const ID = "0b0c1a52-6f8b-4a55-8f1e-2f7a2f0f4f11";
const NEW_ID = "77777777-6f8b-4a55-8f1e-2f7a2f0f4f11";
const ACME = { key: rowKey("Acme", "Engineer"), rowNumber: 3 };
const move = (label: string, expected: string[]) => ({
  type: "setStatus" as const,
  ref: ACME,
  label,
  expected,
});

/** The service over an in-memory file, already opened as the tracker. */
async function connected(name = "Jobs.xlsx") {
  const files = new Map<string, FakeFile>([
    [ID, new FakeFile(name, await trackerXlsx(baseTables()))],
  ]);
  let now = 1000;
  const store = {
    move: vi.fn(async (from: string, to: string) => {
      files.set(to, must(files.get(from)));
      files.delete(from);
    }),
    keepOnly: vi.fn(async (id: string | null) => {
      for (const k of [...files.keys()]) if (k !== id) files.delete(k);
    }),
  };
  const service = new TrackerService({
    backends: createBackendFactory({
      providers: [excelFileProvider(async (id) => files.get(id))],
    }),
    now: () => now++,
    files: store,
  });
  await service.open({ type: "excel-file", fileId: ID, name });
  const file = must(files.get(ID));
  file.writes = 0;
  return { file, files, service, store };
}
const statusOf = async (file: FakeFile) =>
  must((await readTables(file.bytes)).main.find((r) => r[0] === "Acme"))[2];

describe("a tracker in a file", () => {
  beforeEach(() => fakeBrowser.reset());
  afterEach(() => vi.restoreAllMocks());

  it("saves at once and shows what the file holds then", async () => {
    const { file, service } = await connected();
    const outcome = await service.write(move("Offer", ["Applied"]));
    expect(outcome).toMatchObject({
      status: "done",
      result: { ref: { rowNumber: 2 } },
    });
    expect(await statusOf(file)).toBe("Offer");
    const snap = await service.load({ maxAgeMs: 30_000 });
    expect(snap.rows[0]).toMatchObject({ company: "Acme", status: ["Offer"] });
    expect(snap.pendingWrites).toBe(0);
    expect(file.writes).toBe(1);
  });

  it("saves quick changes one after another, in order", async () => {
    const { file, service } = await connected();
    const labels = ["Offer", "Rejected", "Saved", "Tech interview"];
    const outcomes = await Promise.all(
      labels.map((label, i) =>
        service.write(move(label, [labels[i - 1] ?? "Applied"])),
      ),
    );
    expect(outcomes.map((o) => o.status)).toEqual([
      "done",
      "done",
      "done",
      "done",
    ]);
    expect(await statusOf(file)).toBe("Tech interview");
  });

  it("refuses a conflict and shows the other program's change", async () => {
    const { file, service } = await connected();
    const tables = baseTables();
    must(tables.main[2])[2] = "Rejected";
    file.set(await trackerXlsx(tables));
    const outcome = await service.write(move("Offer", ["Applied"]));
    expect(outcome).toMatchObject({
      status: "failed",
      error: { code: "Conflict" },
    });
    expect(await statusOf(file)).toBe("Rejected");
    const snap = await service.load({ maxAgeMs: 30_000 });
    expect(snap.rows.find((r) => r.company === "Acme")?.status).toEqual([
      "Rejected",
    ]);
  });

  it("speaks of the file when a cell can't be written", async () => {
    const { file, service } = await connected();
    const tables = baseTables();
    must(tables.main[0]).push("Score");
    must(tables.main[2])[must(tables.main[0]).length - 1] = 7;
    file.set(await trackerXlsx(tables));
    const outcome = await service.write({
      type: "updateCells",
      ref: ACME,
      changes: { Score: "8" },
      expected: { Score: "7" },
    });
    expect(outcome).toMatchObject({
      status: "failed",
      error: {
        code: "TypedCell",
        message:
          "This cell holds a number or a date in the file. Edit it there.",
      },
    });
  });

  it("answers a read from the stored copy while the file is the same", async () => {
    const { file, service } = await connected();
    const first = await service.load({ maxAgeMs: 30_000 });
    file.reads = 0;
    expect(await service.load({ maxAgeMs: 30_000 })).toEqual(first);
    expect(file.reads).toBe(1); // its date only
    await service.load({ maxAgeMs: 0 });
    expect(file.reads).toBeGreaterThan(1);
  });

  it("a poll picks up another program's change and otherwise does nothing", async () => {
    const { file, service } = await connected();
    const before = await service.load({ maxAgeMs: 30_000 });
    await service.poll();
    expect((await service.load({ maxAgeMs: 30_000 })).loadedAt).toBe(
      before.loadedAt,
    );
    const tables = baseTables();
    tables.main.push(["Hooli", "Dev", "Closed"]);
    file.set(await trackerXlsx(tables));
    await service.poll();
    const stored = (await fakeBrowser.storage.local.get("sh:snapshot"))[
      "sh:snapshot"
    ] as { rows: unknown[] };
    expect(stored.rows).toHaveLength(4);
  });

  it("a failed save leaves the file, says why and stays said until a read is asked for", async () => {
    const { file, service } = await connected();
    const before = file.bytes;
    file.failNext("close", "NoModificationAllowedError");
    expect(await service.write(move("Offer", ["Applied"]))).toEqual({
      status: "failed",
      error: { code: "FileProblem", message: "another program is using it" },
    });
    expect(file.bytes).toBe(before);
    const stored = async () =>
      (await fakeBrowser.storage.local.get("sh:snapshot"))[
        "sh:snapshot"
      ] as Awaited<ReturnType<typeof service.load>>;
    await service.poll();
    expect(await stored()).toMatchObject({
      readOnly: true,
      stale: true,
      error: { code: "FileProblem" },
    });
    expect((await stored()).rows).toHaveLength(3);
    const again = await service.load({ maxAgeMs: 0 });
    expect(again.readOnly).toBe(false);
    expect(again.error).toBeUndefined();
  });

  describe("a change by another program that comes at the same moment", () => {
    const newer = async () => {
      const tables = baseTables();
      tables.main.push(["Hooli", "Dev", "Closed"]);
      return trackerXlsx(tables);
    };
    const companies = async (service: TrackerService) => {
      await service.poll();
      const snap = await service.load({ maxAgeMs: 30_000 });
      return snap.rows.map((r) => r.company);
    };

    it("as a read is seen by the next look", async () => {
      const { file, service } = await connected();
      const bytes = await newer();
      file.afterRead = () => file.set(bytes);
      const snap = await service.load({ maxAgeMs: 0 });
      expect(snap.rows).toHaveLength(3);
      expect(await companies(service)).toContain("Hooli");
    });

    it("as a read that fails is seen by the next look", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const { file, service } = await connected();
      const bytes = await newer();
      file.set(new TextEncoder().encode("half a file"));
      file.afterRead = () => file.set(bytes);
      expect((await service.load({ maxAgeMs: 0 })).error).toBeDefined();
      await service.poll();
      const { "sh:snapshot": stored } =
        await fakeBrowser.storage.local.get("sh:snapshot");
      expect(stored).toMatchObject({ readOnly: false });
      expect(await companies(service)).toContain("Hooli");
    });

    it("as a save that fails is seen by the next look", async () => {
      const { file, service } = await connected();
      file.set(await newer());
      file.failNext("close", "NoModificationAllowedError");
      const outcome = await service.write(move("Offer", ["Applied"]));
      expect(outcome.status).toBe("failed");
      await service.poll();
      const { "sh:snapshot": stored } =
        await fakeBrowser.storage.local.get("sh:snapshot");
      expect((stored as { rows: unknown[] }).rows).toHaveLength(4);
    });
  });

  it("a file that can't be used is not read again until it changes", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { file, service } = await connected();
    file.set(new TextEncoder().encode("half a file"));
    await service.poll();
    file.reads = 0;
    await service.poll();
    expect(file.reads).toBe(1); // its date only
  });

  it("is read-only without access and recovers by itself once it is back", async () => {
    const { file, service } = await connected();
    file.permission.readwrite = "prompt";
    await service.poll();
    let snap = await service.load({ maxAgeMs: 30_000 });
    expect(snap).toMatchObject({
      readOnly: true,
      error: { code: "FileAccess" },
    });
    expect(snap.rows).toHaveLength(3);
    expect(await service.write(move("Offer", ["Applied"]))).toMatchObject({
      status: "failed",
      error: { code: "FileAccess" },
    });
    file.permission.readwrite = "granted";
    await service.poll();
    snap = await service.load({ maxAgeMs: 30_000 });
    expect(snap.readOnly).toBe(false);
  });

  it("says in plain words that a damaged or foreign file can't be used", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { file, service } = await connected();
    file.set(new TextEncoder().encode("half a file"));
    expect((await service.load()).error).toEqual({
      code: "FileProblem",
      message: "it isn't a readable Excel file",
    });
    const tables = baseTables();
    tables.main = [["Something", "else"]];
    file.set(await trackerXlsx(tables));
    expect((await service.load()).error?.message).toBe(
      "it has no Company and Title columns",
    );
    file.set(await trackerXlsx(baseTables()));
    expect((await service.load()).error).toBeUndefined();
  });

  it("keeps the id when the same file is opened again", async () => {
    const { files, service, store } = await connected();
    files.set(
      NEW_ID,
      new FakeFile("Jobs.xlsx", await trackerXlsx(baseTables())),
    );
    const snap = await service.open({
      type: "excel-file",
      fileId: NEW_ID,
      name: "Jobs.xlsx",
    });
    expect(store.move).toHaveBeenCalledWith(NEW_ID, ID);
    expect(snap.source).toEqual({ id: ID, name: "Jobs.xlsx" });
    expect((await readBackendConfig())?.id).toBe(ID);
  });

  it("switches to another file and forgets the first", async () => {
    const { files, service } = await connected();
    files.set(
      NEW_ID,
      new FakeFile("Other.xlsx", await trackerXlsx(baseTables())),
    );
    await service.open({
      type: "excel-file",
      fileId: NEW_ID,
      name: "Other.xlsx",
    });
    expect((await readBackendConfig())?.id).toBe(NEW_ID);
    expect([...files.keys()]).toEqual([NEW_ID]);
  });

  it("never puts a change made for one tracker into the next one", async () => {
    const { files, service } = await connected();
    const other = new FakeFile("Other.xlsx", await trackerXlsx(baseTables()));
    files.set(NEW_ID, other);
    const opened = service.open({
      type: "excel-file",
      fileId: NEW_ID,
      name: "Other.xlsx",
    });
    const outcome = await service.write(move("Offer", ["Applied"]));
    await opened;
    expect(outcome.status).toBe("failed");
    expect(await statusOf(other)).toBe("Applied");
  });

  it("fails a change that a disconnect overtook", async () => {
    const { file, service } = await connected();
    const gone = service.disconnect();
    const outcome = await service.write(move("Offer", ["Applied"]));
    await gone;
    expect(outcome).toMatchObject({
      status: "failed",
      error: { code: "NotConfigured" },
    });
    expect(await statusOf(file)).toBe("Applied");
  });

  it("a new label is in the file with its colour rule", async () => {
    const { file, service } = await connected();
    const outcome = await service.write({
      type: "addLabels",
      defs: [{ label: "Coffee chat", category: "Applied" }],
    });
    expect(outcome.status).toBe("done");
    const { statuses } = await readTables(file.bytes);
    expect(statuses).toContainEqual(["Coffee chat", "Applied"]);
    const main = await partText(file.bytes, "xl/worksheets/sheet1.xml");
    // A long list stands in pieces: "…"&"…".
    expect(main.replaceAll("&quot;&amp;&quot;", "")).toContain(",coffee chat,");
  });

  it("creates a tracker in the chosen file", async () => {
    const { files, service } = await connected();
    files.set(NEW_ID, new FakeFile("New.xlsx"));
    const { snapshot } = await service.create({
      type: "excel-file",
      statusMode: "history",
      fileId: NEW_ID,
    });
    expect(snapshot).toMatchObject({
      backend: "excel-file",
      source: { id: NEW_ID, name: "New.xlsx" },
      rows: [],
      readOnly: false,
    });
  });

  it("forgets the file on disconnect and leaves it as it is", async () => {
    const { file, files, service } = await connected();
    const before = file.bytes;
    expect((await service.disconnect()).backend).toBeNull();
    expect(files.size).toBe(0);
    expect(file.bytes).toBe(before);
    expect(await service.write(move("Offer", ["Applied"]))).toMatchObject({
      status: "failed",
      error: { code: "NotConfigured" },
    });
  });

  it("asks for set-up on a computer that never opened the file", async () => {
    const { files, service } = await connected();
    files.clear();
    expect((await service.load()).error?.code).toBe("FileUnknown");
  });
});
