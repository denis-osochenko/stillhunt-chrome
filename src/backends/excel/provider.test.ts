import { describe, expect, it } from "vitest";
import { expectTrackerError } from "@@/test/contracts/backend/harness";
import { FakeFileHandle } from "@@/test/fakes/excel/handle";
import { FakeHandles } from "@@/test/fakes/excel/handles";
import { storedRules, trackerBytes } from "@@/test/fakes/excel/tracker";
import {
  ENCRYPTED,
  fixture,
  fixtureParts,
  zipParts,
} from "@@/test/fakes/excel/workbook";
import { must } from "@@/test/helpers/must";
import { PRODUCT_NAME } from "@/config";
import type { StatusMode } from "@/tracker/types";
import { openWorkbook } from "@/xlsx/workbook";
import type { BackendConfig } from "../types";
import { excelProvider } from "./provider";

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

async function provider(files: Record<string, FakeFileHandle> = {}) {
  const handles = new FakeHandles();
  for (const [id, handle] of Object.entries(files))
    await handles.put(id, handle.asHandle());
  return { handles, excel: excelProvider({ handles }) };
}

const file = (bytes?: Uint8Array) => new FakeFileHandle("Jobs.xlsx", bytes);

const partOf = async (bytes: Uint8Array, sheet: number): Promise<string> => {
  const wb = await openWorkbook(bytes);
  return must(await wb.pkg.text(must(wb.sheets[sheet]).path));
};

async function create(statusMode: StatusMode) {
  const handle = file();
  const { excel } = await provider({ [ID]: handle });
  const config = await excel.create({
    title: "ignored",
    statusMode,
    fileId: ID,
  });
  return { handle, excel, config };
}

describe("excelProvider create", () => {
  it.each<StatusMode>(["single", "history"])(
    "writes a whole tracker in %s mode",
    async (mode) => {
      const { handle, excel, config } = await create(mode);
      expect(config).toEqual({ type: "excel", id: ID, name: "Jobs.xlsx" });
      expect(handle.saves).toBe(1);
      const wb = await openWorkbook(handle.bytes);
      expect(wb.sheets.map((s) => s.name)).toEqual([
        "Tracker",
        "Statuses",
        "Categories",
        "Settings",
      ]);
      const main = await partOf(handle.bytes, 0);
      expect(main).toContain('state="frozen"');
      expect(main).toContain("<autoFilter ");
      expect(main).toContain("<cols>");
      expect(main.includes("Statuses!$A$2:$A$500")).toBe(mode === "single");
      expect((await storedRules(handle.bytes)).ours).toBeGreaterThan(1);
      expect(await partOf(handle.bytes, 1)).toContain("Categories!$A$2:$A$500");
      const loaded = await excel.build(config).load();
      expect(loaded.schema.statusMode).toBe(mode);
      expect(loaded.schema.labels.length).toBeGreaterThan(3);
      expect(loaded.schema.categories.some((c) => c.color)).toBe(true);
      expect(loaded.rows).toEqual([]);
    },
  );

  it("is already tidy: opening it writes nothing", async () => {
    const { handle, excel, config } = await create("single");
    const backend = excel.build(config);
    await backend.ensureSchema();
    await backend.ensureFormatting();
    await backend.load();
    expect(handle.writables).toBe(1);
  });

  it("needs a file id and a handle", async () => {
    const { excel } = await provider();
    await expectTrackerError(
      excel.create({ title: "", statusMode: "single" }),
      "NotConfigured",
    );
    await expectTrackerError(
      excel.create({ title: "", statusMode: "single", fileId: ID }),
      "FileNotHere",
    );
    expect(() => excel.build({ type: "excel", id: "" })).toThrow(
      "Could not open the tracker.",
    );
    expect(excel.immediate).toBe(true);
  });
});

describe("excelProvider inspect", () => {
  it("previews a tracker without writing", async () => {
    const handle = file(await fixture("excel-windows"));
    const { excel } = await provider({ [ID]: handle });
    expect(await excel.inspect(ID)).toEqual({
      tab: "Tracker",
      isTracker: true,
      missingColumns: [],
      missingTabs: [],
      dataRows: 5,
      canEdit: true,
    });
    expect(handle.writables).toBe(0);
  });

  it("says what a spreadsheet lacks", async () => {
    const handle = file(await trackerBytes({ main: [["Name"], ["Ann"]] }));
    const { excel } = await provider({ [ID]: handle });
    const preview = await excel.inspect(ID);
    expect(preview.isTracker).toBe(false);
    expect(preview.missingTabs).toEqual(["Statuses", "Categories", "Settings"]);
    expect(preview.missingColumns).toContain("Company");
    expect(preview.dataRows).toBe(1);
  });

  it.each([
    [
      ENCRYPTED,
      `“Jobs.xlsx” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    ],
    [
      new Uint8Array([1, 2, 3, 4]),
      `“Jobs.xlsx” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    ],
  ])("refuses in set-up words", async (bytes, message) => {
    const { excel } = await provider({ [ID]: file(bytes) });
    const err = await expectTrackerError(excel.inspect(ID), "FileProblem");
    expect(err.message).toBe(message);
  });

  it("names what it cannot keep", async () => {
    const bytes = await zipParts({
      ...fixtureParts("excel-windows"),
      "xl/vbaProject.bin": new Uint8Array([1]),
    });
    const { excel } = await provider({ [ID]: file(bytes) });
    const err = await expectTrackerError(excel.inspect(ID), "FileProblem");
    expect(err.message).toBe(
      `“Jobs.xlsx” contains macros, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    );
  });

  it("passes on that access is needed", async () => {
    const handle = file();
    handle.permission = "prompt";
    const { excel } = await provider({ [ID]: handle });
    await expectTrackerError(excel.inspect(ID), "FileAccess");
  });
});

describe("excelProvider adopt and prune", () => {
  const current: BackendConfig = { type: "excel", id: ID, name: "Jobs.xlsx" };
  const next: BackendConfig = { type: "excel", id: OTHER, name: "Jobs.xlsx" };

  it("keeps the id when this browser has no handle for it", async () => {
    const made = file();
    const { excel, handles } = await provider({ [OTHER]: made });
    expect(await excel.adopt?.(next, current)).toEqual(current);
    expect([...handles.map.keys()]).toEqual([ID]);
    expect(await handles.get(ID)).toBe(made.asHandle());
  });

  it("keeps the id when the old file is gone", async () => {
    const old = file();
    old.fail("getFile", "NotFoundError");
    const { excel } = await provider({ [ID]: old, [OTHER]: file() });
    expect(await excel.adopt?.(next, current)).toEqual(current);
  });

  it.each<[string, BackendConfig, BackendConfig | null]>([
    ["the old file is still there", next, current],
    ["the name differs", { ...next, name: "New.xlsx" }, current],
    ["there is no tracker", next, null],
    ["the tracker is a sheet", next, { type: "google-sheets", id: ID }],
    ["it is the same id", current, current],
  ])("takes the new id when %s", async (_, to, from) => {
    const { excel, handles } = await provider({
      [ID]: file(),
      [OTHER]: file(),
    });
    expect(await excel.adopt?.(to, from)).toBe(to);
    expect(handles.map.size).toBe(2);
  });

  it("changes nothing when the new handle is missing", async () => {
    const { excel } = await provider();
    expect(await excel.adopt?.(next, current)).toBe(next);
  });

  it("drops every handle but the tracker's", async () => {
    const { excel, handles } = await provider({
      [ID]: file(),
      [OTHER]: file(),
    });
    await excel.prune?.(current);
    expect([...handles.map.keys()]).toEqual([ID]);
    await excel.prune?.({ type: "google-sheets", id: ID });
    expect(handles.map.size).toBe(0);
  });
});
