import { describe, expect, it } from "vitest";
import { fakeFileHandle, fakeHandleStore } from "@@/test/fakes/file-handle";
import {
  baseTables,
  cellAt,
  expectTrackerError,
  historyTables,
  ref,
} from "@@/test/contracts/backend/harness";
import {
  excelHarness,
  pivotOnTrackerBytes,
  readTables,
  workbookBytes,
} from "@@/test/helpers/excel-backend";
import { partsOf, zipOf } from "@@/test/helpers/xlsx";
import { localDateToSerial } from "@/tracker/dates";
import type { TrackerTables } from "@/tracker/parse";
import { ExcelBackend } from "./backend";
import { TrackerFile } from "./file";
import { Workbook } from "./book/workbook";

const TODAY = "2026-03-15";
const row = (t: TrackerTables, company: string) =>
  t.main.find((r) => r[0] === company) ?? [];

/** The base tables with a Priority column (values p1, p2 ...) after Referral. */
function withPriority(): TrackerTables {
  const t = baseTables();
  t.main = t.main.map((r, i) => [...r, i === 0 ? "Priority" : `p${i}`]);
  return t;
}

/** The base tables with a Notes value changed on one row. */
function withNotes(company: string, notes: string): TrackerTables {
  const t = baseTables();
  t.main = t.main.map((r) =>
    r[0] === company ? [...r.slice(0, 5), notes, ...r.slice(6)] : r,
  );
  return t;
}

/** A workbook whose date system is 1904: the date cells hold 1904 serials. */
async function date1904Bytes(tables: TrackerTables): Promise<Uint8Array> {
  const parts = await partsOf(await workbookBytes({ tables }));
  parts["xl/workbook.xml"] = (parts["xl/workbook.xml"] ?? "").replace(
    "<sheets>",
    '<workbookPr date1904="1"/><sheets>',
  );
  return zipOf(parts);
}

describe("extras survive the writes", () => {
  it("keeps an extra tab, column, user rule and formula through insert, status change, edit and undo", async () => {
    const h = await excelHarness(
      { tables: withPriority(), userRules: ['$H2="x"'], formulas: ["1:7"] },
      { formatOnLoad: false },
    );
    const book = await Workbook.open(h.handle.bytes());
    book.addSheet("Extra").set(0, 0, "keep");
    h.handle.setBytes(await book.save());
    const priorities = ["p1", "p2", "p3"];
    const check = async () => {
      const after = await Workbook.open(h.handle.bytes());
      expect(after.tab("Extra")?.table()).toEqual([["keep"]]);
      expect(after.main().formulas().size).toBe(1);
      const t = await h.read();
      expect(t.main[0]?.[7]).toBe("Priority");
      expect(t.main.flatMap((r) => r.slice(7))).toEqual(
        expect.arrayContaining(priorities),
      );
      expect((await h.readRules()).user).toEqual(['$H2="x"']);
    };
    await h.backend.insertRow({
      company: "Hooli",
      title: "Dev",
      status: "Saved",
    });
    await check();
    const moved = await h.backend.setStatus(
      ref("Acme", "Engineer", 3),
      "Tech interview",
      ["Applied"],
    );
    await check();
    await h.backend.updateCells(
      ref("Globex", "Designer", 2),
      { Notes: "edited" },
      {},
    );
    await check();
    await h.backend.undoStatus(moved.ref, moved.transition.undo, "2026-03-01", [
      "Tech interview",
    ]);
    await check();
    expect(
      cellAt(await h.read(), 2, "Notes") + cellAt(await h.read(), 3, "Notes"),
    ).toContain("edited");
  });
});

describe("writes against a file that changes", () => {
  it("keeps another program's change and applies the op on top of it", async () => {
    const h = await excelHarness(
      { tables: baseTables() },
      { formatOnLoad: false },
    );
    const outside = await workbookBytes({
      tables: withNotes("Initech", "outside"),
    });
    const write = h.handle.createWritable.bind(h.handle);
    let changed = false;
    h.handle.createWritable = async () => {
      if (!changed) {
        changed = true;
        h.handle.setBytes(outside);
      }
      return write();
    };
    await h.backend.setStatus(ref("Globex", "Designer", 2), "Tech interview", [
      "Saved",
    ]);
    const t = await h.read();
    expect(row(t, "Initech")[5]).toBe("outside");
    expect(row(t, "Globex")[2]).toBe("Tech interview");
  });

  it("refuses an op that keeps losing the race with FileLocked and keeps the other program's bytes", async () => {
    const h = await excelHarness(
      { tables: baseTables() },
      { formatOnLoad: false },
    );
    const write = h.handle.createWritable.bind(h.handle);
    let attempts = 0;
    h.handle.createWritable = async () => {
      attempts++;
      h.handle.setBytes(
        await workbookBytes({
          tables: withNotes("Initech", `other ${attempts}`),
        }),
      );
      return write();
    };
    await expectTrackerError(
      h.backend.setStatus(ref("Globex", "Designer", 2), "Tech interview", [
        "Saved",
      ]),
      "FileLocked",
    );
    expect(attempts).toBe(6);
    expect(row(await h.read(), "Initech")[5]).toBe("other 6");
    expect(row(await h.read(), "Globex")[2]).toBe("Saved");
  });

  it("keeps the file when closing the new bytes fails", async () => {
    const h = await excelHarness(
      { tables: baseTables() },
      { formatOnLoad: false },
    );
    const before = h.handle.bytes();
    h.handle.failNext("close", "UnknownError");
    await expectTrackerError(
      h.backend.setStatus(ref("Globex", "Designer", 2), "Tech interview", [
        "Saved",
      ]),
      "FileReadOnly",
    );
    expect(h.handle.bytes()).toEqual(before);
  });
});

/** The bytes of a workbook with one more validation on the Tracker tab, after the ones it has. */
async function withValidation(
  bytes: Uint8Array,
  dv: string,
): Promise<Uint8Array> {
  const parts = await partsOf(bytes);
  parts["xl/worksheets/sheet1.xml"] = (
    parts["xl/worksheets/sheet1.xml"] ?? ""
  ).replace(
    "</worksheet>",
    `<dataValidations count="1">${dv}</dataValidations></worksheet>`,
  );
  return zipOf(parts);
}

/** A user's dropdown with the same attributes as ours, reading Statuses on column I. */
const USER_LIST =
  '<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="I2:I100"><formula1>Statuses!$A$2:$A$1000</formula1></dataValidation>';

describe("history mode keeps the user's dropdowns", () => {
  it("keeps a user's list on another column through load, and a second load writes nothing", async () => {
    const h = await excelHarness({ tables: historyTables() });
    h.handle.setBytes(await withValidation(h.handle.bytes(), USER_LIST));
    await h.backend.load();
    expect(
      (await partsOf(h.handle.bytes()))["xl/worksheets/sheet1.xml"],
    ).toContain(USER_LIST);
    const write = h.handle.createWritable.bind(h.handle);
    let writes = 0;
    h.handle.createWritable = async () => {
      writes++;
      return write();
    };
    await h.backend.load();
    expect(writes).toBe(0);
    expect(
      (await partsOf(h.handle.bytes()))["xl/worksheets/sheet1.xml"],
    ).toContain(USER_LIST);
  });

  it("keeps a user's list on another column when switching from single to history", async () => {
    const h = await excelHarness(
      { tables: baseTables() },
      { formatOnLoad: false },
    );
    h.handle.setBytes(await withValidation(h.handle.bytes(), USER_LIST));
    await h.backend.setStatusMode("single");
    await h.backend.setStatusMode("history");
    const xml =
      (await partsOf(h.handle.bytes()))["xl/worksheets/sheet1.xml"] ?? "";
    expect(xml).toContain(USER_LIST);
    expect(xml).not.toContain('sqref="D2:D1048576"');
  });
});

describe("refusals write nothing", () => {
  it("an op that throws leaves the bytes and does not write", async () => {
    const h = await excelHarness(
      { tables: baseTables() },
      { formatOnLoad: false },
    );
    const before = h.handle.bytes();
    await expectTrackerError(
      h.backend.setStatus(ref("Globex", "Designer", 2), "bad,label", ["Saved"]),
      "SchemaInvalid",
    );
    expect(h.handle.bytes()).toEqual(before);
  });

  it("a pivot table on the tracker tab is refused by load and insert, and nothing is written", async () => {
    const bytes = await pivotOnTrackerBytes();
    const handle = fakeFileHandle({ name: "tracker.xlsx", bytes });
    const file = new TrackerFile(fakeHandleStore({ f1: handle }), "f1");
    const backend = new ExcelBackend(file, { today: () => TODAY });
    const write = handle.createWritable.bind(handle);
    let writes = 0;
    handle.createWritable = async () => {
      writes++;
      return write();
    };
    await expectTrackerError(backend.load(), "FileUnsupported");
    await expectTrackerError(
      backend.insertRow({ company: "Hooli", title: "Dev", status: "Saved" }),
      "FileUnsupported",
    );
    expect(writes).toBe(0);
    expect(handle.bytes()).toEqual(bytes);
  });

  it("a formula in Updated on is not overwritten", async () => {
    const h = await excelHarness(
      { tables: baseTables(), formulas: ["1:4"] },
      { formatOnLoad: false },
    );
    const before = h.handle.bytes();
    await expectTrackerError(
      h.backend.setStatus(ref("Globex", "Designer", 2), "Tech interview", [
        "Saved",
      ]),
      "FormulaCell",
    );
    expect(h.handle.bytes()).toEqual(before);
  });

  it("a typed cell refusal names the file", async () => {
    const t = baseTables();
    t.main = t.main.map((r, i) => (i === 2 ? [...r.slice(0, 6), 46372] : r));
    const h = await excelHarness({ tables: t }, { formatOnLoad: false });
    const err = await expectTrackerError(
      h.backend.updateCells(
        ref("Acme", "Engineer", 3),
        { Notes: "x", Referral: "Y" },
        {},
      ),
      "TypedCell",
    );
    expect(err.message).toBe(
      "This cell holds a number or a date in the file. Edit it there.",
    );
  });
});

describe("dates in the 1904 system", () => {
  it("reads dates as 1900 serials and writes them back in the 1904 system", async () => {
    const tables = baseTables();
    tables.main = tables.main.map((r) =>
      r.map((c, j) =>
        (j === 3 || j === 4) && typeof c === "string" && /^\d{4}-/.test(c)
          ? localDateToSerial(c) - 1462
          : c,
      ),
    );
    const handle = fakeFileHandle({
      name: "t.xlsx",
      bytes: await date1904Bytes(tables),
    });
    const backend = new ExcelBackend(
      new TrackerFile(fakeHandleStore({ f1: handle }), "f1"),
      {
        today: () => TODAY,
        formatOnLoad: false,
      },
    );
    const loaded = await backend.load();
    expect(loaded.rows.find((r) => r.company === "Acme")?.addedOn).toBe(
      "2026-03-01",
    );
    await backend.setStatus(ref("Acme", "Engineer", 3), "Tech interview", [
      "Applied",
    ]);
    const stored = row(await readTables(handle.bytes()), "Acme");
    expect(stored[3]).toBe(localDateToSerial("2026-03-01") - 1462);
    expect(stored[4]).toBe(localDateToSerial(TODAY) - 1462);
  });
});

describe("load on a file that is already in place", () => {
  it.each([
    [
      "a new workbook",
      async () => (await import("./template")).newWorkbook("single"),
    ],
    [
      "a workbook with jobs",
      async () => workbookBytes({ tables: baseTables() }),
    ],
  ])("the second load writes nothing on %s", async (_name, make) => {
    const handle = fakeFileHandle({ name: "t.xlsx", bytes: await make() });
    const backend = new ExcelBackend(
      new TrackerFile(fakeHandleStore({ f1: handle }), "f1"),
      {
        today: () => TODAY,
      },
    );
    await backend.load();
    const once = handle.bytes();
    let writes = 0;
    const write = handle.createWritable.bind(handle);
    handle.createWritable = async () => {
      writes++;
      return write();
    };
    await backend.load();
    expect(writes).toBe(0);
    expect(handle.bytes()).toEqual(once);
  });
});

describe("load brings the look and seeds up to date", () => {
  it("rewrites rules that came in the long form once, then writes nothing", async () => {
    const { SEED_LABELS } = await import("@/tracker/labels");
    const { SEED_CATEGORIES } = await import("@/tracker/categories");
    const { ruleSpecs } = await import("@/tracker/colors");
    const { compactRuleFormula, columnLetter, ruleFormula } =
      await import("@/tracker/formulas");
    const { STANDARD_COLUMNS } = await import("@/tracker/columns");
    const { descendants, setText } = await import("./container/xml");
    const { ourRules } = await import("./rules");
    const col = columnLetter(STANDARD_COLUMNS.indexOf("Status"));
    const specs = ruleSpecs(SEED_LABELS, SEED_CATEGORIES);
    const book = await Workbook.open(
      await (await import("./template")).newWorkbook("single"),
    );
    descendants(book.main().root, "cfRule").forEach((rule, i) => {
      const f = descendants(rule, "formula")[0];
      if (f) setText(f, ruleFormula(specs[i] as never, col));
    });
    book.main().touch();
    const handle = fakeFileHandle({ name: "t.xlsx", bytes: await book.save() });
    const backend = new ExcelBackend(
      new TrackerFile(fakeHandleStore({ f1: handle }), "f1"),
      {
        today: () => TODAY,
      },
    );
    let writes = 0;
    const write = handle.createWritable.bind(handle);
    handle.createWritable = async () => {
      writes++;
      return write();
    };
    await backend.load();
    expect(writes).toBe(1);
    const stored = await Workbook.open(handle.bytes());
    expect(ourRules(stored)).toEqual(
      specs.map((s) => compactRuleFormula(s, col)),
    );
    await backend.load();
    expect(writes).toBe(1);
  });

  it("seeds a missing Statuses tab and a blank Categories table on load", async () => {
    const { SEED_LABELS } = await import("@/tracker/labels");
    const { statusesTable } = await import("@/tracker/tabs");
    const { categoriesTable, SEED_CATEGORIES } =
      await import("@/tracker/categories");
    const h = await excelHarness({ tables: { main: baseTables().main } });
    await h.backend.load();
    const t = await h.read();
    expect(t.statuses).toEqual(statusesTable(SEED_LABELS));
    expect(t.categories?.length).toBe(categoriesTable(SEED_CATEGORIES).length);
    expect(t.settings?.length).toBeGreaterThan(0);
  });
});
