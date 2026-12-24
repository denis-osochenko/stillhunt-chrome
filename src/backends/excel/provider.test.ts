import { describe, expect, it } from "vitest";
import { FakeDisk } from "@@/test/fakes/excel/file-handle";
import { buildXlsx, readXlsx } from "@@/test/helpers/xlsx";
import { trackerDisk } from "@@/test/helpers/excel-tracker";
import { memoryHandles } from "@@/test/helpers/excel-service";
import type { FileHandle } from "./local-file";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { excelProvider } from "./provider";

const providerFor = (disk: FakeDisk): ReturnType<typeof excelProvider> =>
  excelProvider({
    get: async (id) => (id === "f1" ? disk.handle : undefined),
    put: async () => {},
    keepOnly: async () => {},
  });

describe("create", () => {
  it.each(["single", "history"] as const)(
    "writes a whole tracker into the chosen file (%s)",
    async (statusMode) => {
      const disk = new FakeDisk(new Uint8Array(), "Jobs.xlsx");
      const provider = providerFor(disk);
      const config = await provider.create({
        title: "ignored",
        statusMode,
        fileId: "f1",
      });
      expect(config).toEqual({ type: "excel", id: "f1", name: "Jobs.xlsx" });
      expect(disk.writes).toBe(1);
      const { file, tables, rules, part } = await readXlsx(disk.bytes);
      expect(file.book.sheets.map((s) => s.name)).toEqual([
        "Tracker",
        "Statuses",
        "Categories",
        "Settings",
      ]);
      expect(tables.main).toEqual([[...STANDARD_COLUMNS]]);
      expect(tables.settings[1]).toEqual([
        "Status mode",
        statusMode === "single" ? "Single" : "History",
      ]);
      expect(rules.ours).toBe(4);
      const main = await part("xl/worksheets/sheet1.xml");
      expect(main).toContain('<autoFilter ref="A1:H1000"/>');
      expect(main).toContain('ySplit="1"');
      expect(main.includes("Statuses!$A$2:$A$17")).toBe(
        statusMode === "single",
      );
      expect(await part("xl/worksheets/sheet2.xml")).toContain(
        'sqref="B2:B1048576"><formula1>Categories!$A$2:$A$6</formula1>',
      );
      // Nothing is out of place in a new file.
      await provider.build(config).load();
      expect(disk.writes).toBe(1);
    },
  );

  it("needs a chosen file", async () => {
    await expect(
      providerFor(new FakeDisk()).create({ title: "", statusMode: "single" }),
    ).rejects.toMatchObject({ code: "BadRequest" });
  });
});

describe("inspect", () => {
  it("describes a tracker with read access only", async () => {
    const disk = await trackerDisk();
    const modes: string[] = [];
    disk.handle.queryPermission = async ({ mode }) => {
      modes.push(mode);
      return mode === "read" ? "granted" : "prompt";
    };
    expect(await providerFor(disk).inspect("f1")).toEqual({
      tab: "Tracker",
      isTracker: true,
      missingColumns: ["Link", "Salary"],
      missingTabs: [],
      dataRows: 3,
      canEdit: true,
    });
    expect(modes).toEqual(["read"]);
    expect(disk.writes).toBe(0);
  });

  it("previews a file that is not a tracker yet, then makes it one", async () => {
    const disk = new FakeDisk(
      await buildXlsx({
        sheets: [{ name: "Sheet1", rows: [["Firm"], ["x"]] }],
      }),
    );
    const provider = providerFor(disk);
    expect(await provider.inspect("f1")).toMatchObject({
      tab: "Sheet1",
      isTracker: false,
      missingColumns: [...STANDARD_COLUMNS],
      missingTabs: ["Statuses", "Categories", "Settings"],
      dataRows: 1,
    });
    expect(disk.writes).toBe(0);
    const backend = provider.build({ type: "excel", id: "f1" });
    await backend.ensureSchema();
    expect((await backend.load()).schema.extraHeaders).toEqual(["Firm"]);
    const { tables } = await readXlsx(disk.bytes);
    expect(tables.main[0]).toEqual(["Firm", ...STANDARD_COLUMNS]);
  });

  it("opens an empty workbook", async () => {
    const disk = new FakeDisk(
      await buildXlsx({ sheets: [{ name: "Sheet1" }] }),
    );
    const provider = providerFor(disk);
    expect(await provider.inspect("f1")).toMatchObject({ dataRows: 0 });
    await provider.build({ type: "excel", id: "f1" }).ensureSchema();
    const { tables } = await readXlsx(disk.bytes);
    expect(tables.main).toEqual([[...STANDARD_COLUMNS]]);
  });
});

describe("a computer without the file", () => {
  it("says so on every call", async () => {
    const provider = providerFor(new FakeDisk());
    const missing = { code: "FileNotHere" };
    await expect(provider.inspect("other")).rejects.toMatchObject(missing);
    await expect(
      provider.build({ type: "excel", id: "other" }).load(),
    ).rejects.toMatchObject(missing);
  });
});

describe("handles of chosen files", () => {
  const picked = { type: "excel" as const, id: "new", name: "Jobs.xlsx" };
  const synced = { type: "excel" as const, id: "old", name: "Jobs.xlsx" };
  const mine = new FakeDisk().handle;
  const computer = (start: Record<string, FileHandle>) => {
    const handles = memoryHandles<FileHandle>(start);
    return { handles, provider: excelProvider(handles) };
  };

  it("the tracker another computer set up keeps its id when opened here", async () => {
    const { handles, provider } = computer({ new: mine });
    expect(await provider.claim?.(picked, synced)).toEqual(synced);
    expect(await handles.get("old")).toBe(mine);
  });

  it.each([
    ["there was no tracker", null, {}],
    [
      "it was a Google sheet",
      { ...synced, type: "google-sheets" as const },
      {},
    ],
    ["the file has another name", { ...synced, name: "Other.xlsx" }, {}],
    ["this computer has that file already", synced, { old: mine }],
  ])("a chosen file is its own tracker when %s", async (_, previous, more) => {
    const { provider } = computer({ new: mine, ...more });
    expect(await provider.claim?.(picked, previous)).toEqual(picked);
  });

  it("release keeps the current tracker's file only", async () => {
    const { handles, provider } = computer({ new: mine, old: mine });
    await provider.release?.("new");
    expect(handles.ids()).toEqual(["new"]);
  });
});
