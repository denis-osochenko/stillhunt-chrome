import { describe, expect, it } from "vitest";
import {
  expectTrackerError,
  baseTables,
  NEW_ROW,
  ref,
} from "@@/test/contracts/backend/harness";
import { FakeFileHandle } from "@@/test/fakes/excel/handle";
import { FakeHandles } from "@@/test/fakes/excel/handles";
import {
  storedRules,
  storedTables,
  trackerBytes,
  type TrackerFileOptions,
} from "@@/test/fakes/excel/tracker";
import {
  ENCRYPTED,
  fixture,
  fixtureParts,
  zipParts,
} from "@@/test/fakes/excel/workbook";
import { must } from "@@/test/helpers/must";
import { PRODUCT_NAME } from "@/config";
import type { TrackerTables } from "@/tracker/parse";
import { rowKey } from "@/tracker/keys";
import { readZip } from "@/xlsx/zip";
import { openWorkbook } from "@/xlsx/workbook";
import { XlsxBackend } from "./backend";
import { FileSource } from "./file";

const TODAY = "2026-03-15";
const STALE =
  '=AND(N("stillhunt:v1")=0,ROW()>1,ISNUMBER(MATCH("x",{"y"},0)))'.slice(1);

async function onFile(bytes: Uint8Array) {
  const handle = new FakeFileHandle("Jobs.xlsx", bytes);
  const handles = new FakeHandles();
  await handles.put("id", handle.asHandle());
  const backend = new XlsxBackend(new FileSource(handles, "id", "Jobs.xlsx"), {
    today: () => TODAY,
  });
  return { handle, backend };
}

const seeded = async (
  tables: TrackerTables = baseTables(),
  options: TrackerFileOptions = {},
) => onFile(await trackerBytes(tables, options));

const columnOf = async (bytes: Uint8Array, name: string) => {
  const main = (await storedTables(bytes)).main;
  const i = must(main[0]).indexOf(name);
  return main.slice(1).map((r) => String(r[i] ?? ""));
};

const validations = async (bytes: Uint8Array): Promise<string> => {
  const wb = await openWorkbook(bytes);
  const xml = await wb.pkg.text(must(wb.sheets[0]).path);
  return must(xml).match(/<dataValidation\b[^>]*>.*?<\/dataValidation>/g)
    ? must(xml).replace(/^.*?(<dataValidations.*<\/dataValidations>).*$/s, "$1")
    : "";
};

describe("XlsxBackend load", () => {
  it("accepts a workbook downloaded from Google Sheets with its settings", async () => {
    const { backend } = await onFile(await fixture("google-sheets"));
    const loaded = await backend.load();
    expect(loaded.schema.statusMode).toBe("history");
    expect(loaded.schema.labels.map((l) => l.label)).toContain("Phone chat");
    expect(loaded.schema.categories.map((c) => c.color)).toContain("#FFF2CC");
    expect(loaded.rows.map((r) => r.company).sort()).toEqual([
      "Acme",
      "Globex",
      "Hooli",
      "Initech",
      "Umbrella",
    ]);
    expect(loaded.unknownLabels).toEqual([]);
  });

  it.each(["excel-windows", "excel-mac", "google-sheets"])(
    "tidies %s once, then writes nothing",
    async (name) => {
      const { handle, backend } = await onFile(await fixture(name));
      const first = await backend.load();
      const saves = handle.saves;
      expect(saves).toBeLessThanOrEqual(1);
      const second = await backend.load();
      expect(handle.saves).toBe(saves);
      expect(second.rows).toEqual(first.rows);
      expect(second.stamp).toBe(first.stamp);
    },
  );

  it("opening a tidy file makes no writable", async () => {
    const { handle, backend } = await seeded();
    await backend.load();
    const writables = handle.writables;
    await backend.ensureSchema();
    await backend.load();
    await backend.ensureSchema();
    await backend.ensureFormatting();
    await backend.load();
    // ensureSchema appends the missing columns once, ensureFormatting follows.
    expect(handle.writables).toBeLessThanOrEqual(writables + 2);
    const settled = handle.writables;
    await backend.ensureSchema();
    await backend.ensureFormatting();
    await backend.load();
    expect(handle.writables).toBe(settled);
  });

  it("leaves a file without a Status column unformatted", async () => {
    const { handle, backend } = await seeded({
      main: [
        ["Company", "Title"],
        ["Acme", "Engineer"],
      ],
    });
    expect((await backend.load()).rows).toHaveLength(1);
    expect(handle.writables).toBe(0);
  });

  it("adds the side tabs and replaces a stale Sheets-form rule, keeping the user's", async () => {
    const { handle, backend } = await seeded(
      { main: baseTables().main },
      { rules: [STALE, "LEN($A1)>3"] },
    );
    await backend.load();
    const tables = await storedTables(handle.bytes);
    expect(tables.statuses?.[0]).toEqual(["Label", "Category"]);
    expect(tables.categories?.length).toBeGreaterThan(1);
    expect(tables.settings?.length).toBeGreaterThan(1);
    const rules = await storedRules(handle.bytes);
    expect(rules.user).toEqual(["LEN($A1)>3"]);
    expect(rules.ours).toBeGreaterThan(1);
  });

  it("reads and writes dates of a 1904 workbook", async () => {
    const parts = fixtureParts("excel-mac");
    const xml = new TextDecoder().decode(must(parts["xl/workbook.xml"]));
    const plain = await onFile(await zipParts(parts));
    const before = (await plain.backend.load()).rows;
    const shifted = await onFile(
      await zipParts({
        ...parts,
        "xl/workbook.xml": xml.replace(
          /<workbookPr\b/,
          '<workbookPr date1904="1"',
        ),
      }),
    );
    const after = (await shifted.backend.load()).rows;
    const day = (d: string | undefined) => Date.parse(must(d)) / 86_400_000;
    expect(day(after[0]?.updatedOn) - day(before[0]?.updatedOn)).toBe(1462);
    const inserted = await shifted.backend.insertRow({
      ...NEW_ROW,
      company: "Vandelay",
    });
    const row = (await shifted.backend.load()).rows.find(
      (r) => r.ref.key === inserted.key,
    );
    expect(row?.updatedOn).toBe(TODAY);
  });

  it.each([
    ["bytes that are no zip", new Uint8Array([1, 2, 3, 4])],
    ["an encrypted file", ENCRYPTED],
  ])("says %s is not a readable Excel file", async (_, bytes) => {
    const { backend } = await onFile(bytes);
    const err = await expectTrackerError(backend.load(), "FileProblem");
    expect(err.message).toBe(
      "Can't use “Jobs.xlsx”: it isn't a readable Excel file.",
    );
  });

  it("names what it cannot keep and leaves the file", async () => {
    const parts = fixtureParts("excel-windows");
    const bytes = await zipParts({
      ...parts,
      "xl/vbaProject.bin": new Uint8Array([1]),
    });
    const { handle, backend } = await onFile(bytes);
    const err = await expectTrackerError(backend.load(), "FileProblem");
    expect(err.message).toBe(
      `Can't use “Jobs.xlsx”: it contains macros, which ${PRODUCT_NAME} can't keep safely.`,
    );
    expect(handle.writables).toBe(0);
  });

  it("throws SchemaInvalid without Company and Title, writing nothing", async () => {
    const { handle, backend } = await seeded({ main: [["Status"], ["Saved"]] });
    await expectTrackerError(backend.load(), "SchemaInvalid");
    expect(handle.writables).toBe(0);
  });
});

describe("XlsxBackend writes", () => {
  it("switches the status mode, leaving the user's validation alone", async () => {
    const own =
      '<dataValidations count="1"><dataValidation type="whole" sqref="F2:F9"><formula1>1</formula1></dataValidation></dataValidations>';
    const { handle, backend } = await seeded(baseTables(), { after: own });
    await backend.load();
    expect(await validations(handle.bytes)).toContain("Statuses!$A$2:$A$500");
    await backend.setStatusMode("history");
    const history = await validations(handle.bytes);
    expect(history).not.toContain("Statuses!");
    expect(history).toContain('sqref="F2:F9"');
    await backend.setStatusMode("single");
    const single = await validations(handle.bytes);
    expect(single).toContain("Statuses!$A$2:$A$500");
    expect(single).toContain('sqref="F2:F9"');
  });

  it("keeps an edit made outside before the save", async () => {
    const { handle, backend } = await seeded();
    await backend.load();
    const theirs = await onFile(handle.bytes);
    await theirs.backend.updateCells(
      ref("Globex", "Designer", 2),
      { Notes: "from Excel" },
      { Notes: "" },
    );
    handle.edit(theirs.handle.bytes);
    await backend.setStatus(ref("Acme", "Engineer", 3), "Offer", ["Applied"]);
    expect(await columnOf(handle.bytes, "Notes")).toContain("from Excel");
    expect(await columnOf(handle.bytes, "Status")).toContain("Offer");
  });

  it("refuses a status changed outside and leaves the file", async () => {
    const { handle, backend } = await seeded();
    await backend.load();
    const before = handle.bytes;
    await expectTrackerError(
      backend.setStatus(ref("Acme", "Engineer", 3), "Offer", ["Saved"]),
      "Conflict",
    );
    expect(handle.bytes).toBe(before);
  });

  it("writes nothing for a status that stays", async () => {
    const { handle, backend } = await seeded();
    await backend.load();
    const writables = handle.writables;
    await backend.setStatus(ref("Acme", "Engineer", 3), "Applied", ["Applied"]);
    await backend.addLabels([{ label: "Applied", category: "Applied" }]);
    expect(handle.writables).toBe(writables);
  });

  it("redoes a save when the file changes before it closes", async () => {
    const { handle, backend } = await seeded();
    await backend.load();
    const theirs = await onFile(handle.bytes);
    await theirs.backend.updateCells(
      ref("Globex", "Designer", 2),
      { Notes: "meanwhile" },
      { Notes: "" },
    );
    handle.beforeClose = () => {
      handle.beforeClose = undefined;
      handle.edit(theirs.handle.bytes);
    };
    await backend.setStatus(ref("Acme", "Engineer", 3), "Offer", ["Applied"]);
    expect(await columnOf(handle.bytes, "Notes")).toContain("meanwhile");
    expect(await columnOf(handle.bytes, "Status")).toContain("Offer");
  });

  it("gives up after three such changes and keeps the outside bytes", async () => {
    const { handle, backend } = await seeded();
    await backend.load();
    const outside = handle.bytes;
    let edits = 0;
    handle.beforeClose = () => {
      edits++;
      handle.edit(outside);
    };
    const err = await expectTrackerError(
      backend.setStatus(ref("Acme", "Engineer", 3), "Offer", ["Applied"]),
      "FileProblem",
    );
    expect(err.message).toBe(
      "Can't use “Jobs.xlsx”: another program is using it.",
    );
    expect(edits).toBe(3);
    expect(handle.bytes).toBe(outside);
  });

  it("fails a load whose tidy cannot be written", async () => {
    const { handle, backend } = await seeded();
    handle.fail("close", "NoModificationAllowedError");
    await expectTrackerError(backend.load(), "FileProblem");
  });

  it("keeps everything else of a rich workbook pointing at the same jobs", async () => {
    const source = await fixture("excel-windows");
    const names = readZip(source).map((e) => e.name);
    const { handle, backend } = await onFile(source);
    await backend.load();
    const ref0 = await backend.insertRow({
      company: "Vandelay",
      title: "Importer",
      status: "Saved",
    });
    const rows = (await backend.load()).rows;
    const initech = must(rows.find((r) => r.company === "Initech"));
    await backend.setStatus(
      { key: rowKey(initech.company, initech.title), rowNumber: 2 },
      "Offer",
      initech.status,
    );
    expect(ref0.rowNumber).toBeGreaterThan(1);

    const kept = readZip(handle.bytes).map((e) => e.name);
    expect(names.filter((n) => !kept.includes(n))).toEqual([
      "xl/calcChain.xml",
    ]);
    const wb = await openWorkbook(handle.bytes);
    expect(wb.sheets.map((s) => s.name)).toEqual([
      "Tracker",
      "Statuses",
      "Categories",
      "Settings",
      "Stats",
    ]);
    const main = wb.worksheet(must(wb.sheets[0]));
    const companies = main.grid().map((r) => r?.[0]?.value);
    const rowOf = (company: string) => companies.indexOf(company) + 1;
    // The comment was on the Notes cell of Initech's row.
    const comments = must(await wb.pkg.text("xl/comments1.xml"));
    expect(comments).toContain(`ref="H${rowOf("Initech")}"`);
    const xml = must(await wb.pkg.text(must(wb.sheets[0]).path));
    // Each job's age formula still counts from its own row.
    const formulas = [...xml.matchAll(/<c r="J(\d+)"[^>]*><f>([^<]*)<\/f>/g)];
    expect(formulas).toHaveLength(5);
    for (const [, row, formula] of formulas)
      expect(formula).toBe(`TODAY()-F${row}`);
    expect(main.read(1, 9)?.value).toBe("Age");
    expect(xml).toContain("urgent");
    expect(xml).toContain("<hyperlink ");
  });
});
