import { describe, expect, it } from "vitest";
import { rowKey } from "@/tracker/keys";
import { baseTables } from "@@/test/contracts/backend/harness";
import { runBackendContract } from "@@/test/contracts/backend/suite";
import { FakeFile } from "@@/test/helpers/file-handle";
import {
  excelBackend,
  readTables,
  readRules,
  trackerXlsx,
} from "@@/test/helpers/excel-backend";
import { makeXlsx, partText } from "@@/test/helpers/xlsx";

runBackendContract("excel-file", async (seed) => {
  const file = new FakeFile("t.xlsx", await trackerXlsx(seed.tables, seed));
  return {
    // Tabs and colours on load have their own tests; sorting on load is part of the contract.
    backend: excelBackend(file, {
      today: () => seed.today,
      formatOnLoad: false,
    }),
    read: () => readTables(file.bytes),
    readRules: () => readRules(file.bytes),
  };
});

const ACME = { key: rowKey("Acme", "Engineer"), rowNumber: 3 };
const make = async () => {
  const file = new FakeFile("t.xlsx", await trackerXlsx(baseTables()));
  const backend = excelBackend(file, { today: () => "2026-03-15" });
  await backend.load();
  file.writes = 0;
  return { file, backend };
};

describe("saving beside another program", () => {
  it("applies the change to what the file holds now", async () => {
    const { file, backend } = await make();
    const other = excelBackend(file, { today: () => "2026-03-15" });
    await other.updateCells(ACME, { Notes: "from Excel" }, {});
    await backend.setStatus(ACME, "Offer", ["Applied"]);
    const { main } = await readTables(file.bytes);
    expect(main[1]).toEqual([
      "Acme",
      "Engineer",
      "Offer",
      "2026-03-01",
      46096,
      "from Excel",
      "Bob",
    ]);
  });

  it("starts again when the file changes between the read and the write", async () => {
    const { file, backend } = await make();
    const other = excelBackend(file);
    const { getFile } = file;
    let calls = 0;
    file.getFile = async function (this: FakeFile) {
      calls++;
      // The second look, just before the write, finds another program's change.
      if (calls === 2) {
        file.getFile = getFile;
        await other.updateCells(ACME, { Notes: "late" }, {});
      }
      return getFile.call(file);
    };
    await backend.setStatus(ACME, "Offer", ["Applied"]);
    const { main } = await readTables(file.bytes);
    expect(main[1]?.slice(0, 6)).toEqual([
      "Acme",
      "Engineer",
      "Offer",
      "2026-03-01",
      46096,
      "late",
    ]);
  });

  it("refuses a change that conflicts and writes nothing", async () => {
    const { file, backend } = await make();
    await expect(
      backend.setStatus(ACME, "Offer", ["Saved"]),
    ).rejects.toMatchObject({ code: "Conflict" });
    expect(file.writes).toBe(0);
  });

  it("gives up with a reason when the file never holds still", async () => {
    const { file, backend } = await make();
    const { getFile } = file;
    let n = 0;
    file.getFile = async function (this: FakeFile) {
      const tables = baseTables();
      tables.main.push([`New ${n++}`, "x", "Closed"]);
      file.set(await trackerXlsx(tables));
      return getFile.call(file);
    };
    await expect(
      backend.setStatus(ACME, "Offer", ["Applied"]),
    ).rejects.toMatchObject({
      code: "FileProblem",
      message: "another program is using it",
    });
    expect(file.writes).toBe(0);
  });

  it("leaves the file when a save fails", async () => {
    const { file, backend } = await make();
    const before = file.bytes;
    file.failNext("close", "NotAllowedError");
    await expect(
      backend.setStatus(ACME, "Offer", ["Applied"]),
    ).rejects.toMatchObject({ code: "FileProblem" });
    expect(file.bytes).toBe(before);
  });
});

describe("connecting a file that is no tracker yet", () => {
  it("adds the columns beside the user's own, in their style, and the tabs", async () => {
    const file = new FakeFile(
      "b.xlsx",
      await makeXlsx({
        tabs: [
          {
            name: "List",
            rows: [
              ["Item", "Company"],
              ["x", "Acme"],
            ],
            styles: { B1: 1 },
          },
        ],
        xfs: ['<xf numFmtId="0" fontId="0" fillId="1" borderId="0"/>'],
      }),
    );
    const backend = excelBackend(file);
    await backend.ensureSchema();
    expect((await readTables(file.bytes)).main[0]).toEqual([
      "Item",
      "Company",
      "Title",
      "Link",
      "Status",
      "Added on",
      "Updated on",
      "Salary",
      "Notes",
    ]);
    const xml = await partText(file.bytes, "xl/worksheets/sheet1.xml");
    expect(xml).toContain('<c r="C1" t="s" s="1">');
    expect(xml).toContain('<col min="6" max="6" width="12"');
    const { rows, schema } = await backend.load();
    expect(rows.map((r) => r.company)).toEqual(["Acme"]);
    expect(schema.labels.length).toBeGreaterThan(5);
    await backend.insertRow({ company: "New", title: "Job", status: "Saved" });
    expect((await backend.load()).rows).toHaveLength(2);
  });
});
