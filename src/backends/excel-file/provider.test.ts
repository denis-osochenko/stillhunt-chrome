import { describe, expect, it } from "vitest";
import {
  fakeFileHandle,
  fakeHandleStore,
  type FakeFileHandle,
} from "@@/test/fakes/file-handle";
import {
  baseTables,
  expectTrackerError,
} from "@@/test/contracts/backend/harness";
import {
  pivotOnTrackerBytes,
  readTables,
  workbookBytes,
} from "@@/test/helpers/excel-backend";
import { workbookParts, zipOf } from "@@/test/helpers/xlsx";
import { TrackerError } from "@/errors";
import { excelFileProvider } from "./provider";

/** A provider over one file, with the handle the test can inspect. */
function providerFor(handle: FakeFileHandle | undefined) {
  const store = fakeHandleStore(handle ? { f1: handle } : {});
  return { provider: excelFileProvider(store), store };
}

function countWrites(handle: FakeFileHandle): () => number {
  let n = 0;
  const write = handle.createWritable.bind(handle);
  handle.createWritable = async () => {
    n++;
    return write();
  };
  return () => n;
}

describe("excelFileProvider", () => {
  it("is the excel-file type", () => {
    expect(providerFor(undefined).provider.type).toBe("excel-file");
  });

  it("create writes a new workbook into the picked file and names it", async () => {
    const handle = fakeFileHandle({
      name: "jobs.xlsx",
      bytes: new Uint8Array(),
    });
    const { provider } = providerFor(handle);
    const config = await provider.create({
      title: "Jobs",
      statusMode: "history",
      fileId: "f1",
    });
    expect(config).toEqual({ type: "excel-file", id: "f1", name: "jobs.xlsx" });
    const t = await readTables(handle.bytes());
    expect(
      t.settings?.some(
        (r) =>
          String(r[0]).trim() === "Status mode" &&
          String(r[1]).trim() === "History",
      ),
    ).toBe(true);
  });

  it("create without a picked file is FileNotHere", async () => {
    const { provider } = providerFor(undefined);
    await expectTrackerError(
      provider.create({ title: "Jobs", statusMode: "single" }),
      "FileNotHere",
    );
  });

  it("inspect describes a tracker and writes nothing", async () => {
    const bytes = await workbookBytes({ tables: baseTables() });
    const handle = fakeFileHandle({ name: "jobs.xlsx", bytes });
    const writes = countWrites(handle);
    const { provider } = providerFor(handle);
    expect(await provider.inspect("f1")).toEqual({
      tab: "Tracker",
      isTracker: true,
      missingColumns: ["Link", "Salary"],
      missingTabs: [],
      dataRows: 3,
      canEdit: true,
    });
    expect(writes()).toBe(0);
    expect(handle.bytes()).toEqual(bytes);
  });

  it("inspect names the missing tabs and columns", async () => {
    const tables = {
      main: [
        ["Company", "Title", "Notes"],
        ["Acme", "Engineer", "n"],
      ],
    };
    const { provider } = providerFor(
      fakeFileHandle({
        name: "a.xlsx",
        bytes: await workbookBytes({ tables }),
      }),
    );
    const preview = await provider.inspect("f1");
    expect(preview.missingTabs).toEqual(["Statuses", "Categories", "Settings"]);
    expect(preview.missingColumns).toContain("Status");
  });

  it.each([
    ["merged cells over two job rows", "merge"],
    ["a table with a totals row", "totals"],
  ] as const)(
    "inspect refuses %s, as a load would, and leaves the bytes",
    async (_name, kind) => {
      const t = baseTables();
      const header = t.main[0] ?? [];
      const extra =
        kind === "merge"
          ? '<mergeCells count="1"><mergeCell ref="A2:A3"/></mergeCells>'
          : '<tableParts count="1"><tablePart r:id="rId2"/></tableParts>';
      const parts = workbookParts({
        sheets: [{ title: "Tracker", rows: t.main, extra }],
      });
      const withTable: Record<string, string> =
        kind === "totals"
          ? {
              "[Content_Types].xml": (
                parts["[Content_Types].xml"] ?? ""
              ).replace(
                "</Types>",
                '<Override PartName="/xl/tables/table1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/></Types>',
              ),
              "xl/worksheets/_rels/sheet1.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table1.xml"/></Relationships>`,
              "xl/tables/table1.xml": `<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="T" displayName="T" ref="A1:${String.fromCharCode(64 + header.length)}4" totalsRowCount="1"><tableColumns count="${header.length}">${header.map((n, i) => `<tableColumn id="${i + 1}" name="${n}"/>`).join("")}</tableColumns></table>`,
            }
          : {};
      const bytes = await zipOf({ ...parts, ...withTable });
      const handle = fakeFileHandle({ name: "a.xlsx", bytes });
      const writes = countWrites(handle);
      const { provider } = providerFor(handle);
      await expectTrackerError(provider.inspect("f1"), "FileUnsupported");
      expect(writes()).toBe(0);
      expect(handle.bytes()).toEqual(bytes);
    },
  );

  it.each([
    ["no file", undefined, "FileNotHere"],
    ["no access", "denied", "FileAccess"],
    ["not a workbook", "junk", "FileUnreadable"],
    ["a password", "encrypted", "FileProtected"],
  ] as const)(
    "inspect refuses %s and leaves the bytes",
    async (_name, kind, code) => {
      const junk = new Uint8Array([1, 2, 3, 4]);
      const encrypted = new Uint8Array([
        0xd0,
        0xcf,
        0x11,
        0xe0,
        0xa1,
        0xb1,
        0x1a,
        0xe1,
        ...new TextEncoder().encode(
          "E\u0000n\u0000c\u0000r\u0000y\u0000p\u0000t\u0000e\u0000d\u0000P\u0000a\u0000c\u0000k\u0000a\u0000g\u0000e\u0000",
        ),
      ]);
      const handle = fakeFileHandle({
        name: "a.xlsx",
        bytes: kind === "junk" ? junk : kind === "encrypted" ? encrypted : junk,
      });
      if (kind === "denied") handle.permission = "denied";
      const writes = countWrites(handle);
      const { provider } = providerFor(kind === undefined ? undefined : handle);
      const before = handle.bytes();
      await expectTrackerError(provider.inspect("f1"), code);
      expect(writes()).toBe(0);
      expect(handle.bytes()).toEqual(before);
    },
  );

  it("inspect refuses a pivot table on the tracker tab and leaves the bytes", async () => {
    const bytes = await pivotOnTrackerBytes();
    const handle = fakeFileHandle({ name: "a.xlsx", bytes });
    const writes = countWrites(handle);
    const { provider } = providerFor(handle);
    await expectTrackerError(provider.inspect("f1"), "FileUnsupported");
    expect(writes()).toBe(0);
    expect(handle.bytes()).toEqual(bytes);
  });

  it("build without an id is NotConfigured", () => {
    const { provider } = providerFor(undefined);
    expect(() => provider.build({ type: "excel-file", id: "" })).toThrow(
      TrackerError,
    );
  });

  it("retain keeps only the id it is given", async () => {
    const store = fakeHandleStore({
      f1: fakeFileHandle({ name: "a.xlsx", bytes: new Uint8Array() }),
      f2: fakeFileHandle({ name: "b.xlsx", bytes: new Uint8Array() }),
    });
    await excelFileProvider(store).retain?.("f1");
    expect(store.ids()).toEqual(["f1"]);
  });

  it("build returns a backend that reads the file", async () => {
    const handle = fakeFileHandle({
      name: "a.xlsx",
      bytes: await workbookBytes({ tables: baseTables() }),
    });
    const { provider } = providerFor(handle);
    const backend = provider.build({ type: "excel-file", id: "f1" });
    expect((await backend.load()).rows.length).toBe(3);
  });
});
