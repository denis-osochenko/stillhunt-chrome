import { describe, expect, it } from "vitest";
import { categoriesTable } from "@/tracker/categories";
import { localDateToSerial } from "@/tracker/dates";
import { rowKey } from "@/tracker/keys";
import { SEED_LABELS } from "@/tracker/labels";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import { TrackerError, type TrackerErrorCode } from "@/errors";
import { undoStatus, updateCells } from "./row-ops";
import type { Cell } from "@/tracker/parse";
import { parseDocument, type TrackerDocument } from "./table-ops";

function makeDoc(
  mode: "single" | "history" = "single",
  formulas?: string[],
): TrackerDocument {
  return {
    tables: {
      main: [
        [
          "Company",
          "Title",
          "Status",
          "Added on",
          "Updated on",
          "Notes",
          "Foo",
          "Foo",
        ],
        ["Acme", "Eng", "Applied", "2026-03-01", "2026-03-05", "n1", "a", "b"],
        ["Globex", "Dev", "Saved", "", "2026-03-02", "", "", ""],
      ],
      statuses: statusesTable(SEED_LABELS),
      settings: settingsTable({ statusMode: mode }),
      categories: categoriesTable([]),
    },
    rules: [],
    ...(formulas ? { formulas: new Set(formulas) } : {}),
  };
}

const ACME = { key: rowKey("Acme", "Eng"), rowNumber: 2 };

function err(fn: () => unknown): TrackerError {
  try {
    fn();
  } catch (e) {
    if (e instanceof TrackerError) return e;
    throw e;
  }
  throw new Error("did not throw");
}
const code = (fn: () => unknown): TrackerErrorCode => err(fn).code;

describe("updateCells", () => {
  it("edits a user column by header", () => {
    const r = updateCells(makeDoc(), ACME, { Foo: "x" }, { Foo: "a" });
    expect(r.edits).toEqual([
      { rowIndex: 1, columnIndex: 6, value: "x", isDate: false },
    ]);
    expect(r.doc.tables.main[1]?.[6]).toBe("x");
    expect(r.ref).toEqual(ACME);
  });

  it('edits the second of two repeated headers as "Foo (2)"', () => {
    const r = updateCells(makeDoc(), ACME, { "Foo (2)": "y" }, {});
    expect(r.doc.tables.main[1]?.slice(6)).toEqual(["a", "y"]);
  });

  it("refuses Status, Added on and unknown keys", () => {
    for (const k of ["Status", "Added on", "Nope"])
      expect(code(() => updateCells(makeDoc(), ACME, { [k]: "x" }, {}))).toBe(
        "SchemaInvalid",
      );
  });

  it("sets Updated on to a date, written as a date cell", () => {
    const r = updateCells(
      makeDoc(),
      ACME,
      { "Updated on": "2026-04-10" },
      { "Updated on": "2026-03-05" },
    );
    expect(r.edits).toEqual([
      { rowIndex: 1, columnIndex: 4, value: "2026-04-10", isDate: true },
    ]);
    expect(parseDocument(r.doc).rows[0]?.updatedOn).toBe("2026-04-10");
  });

  it("refuses an Updated on that is not a calendar date", () => {
    for (const v of ["", "x", "2026-02-30", "10/04/2026"]) {
      const e = err(() =>
        updateCells(makeDoc(), ACME, { "Updated on": v }, {}),
      );
      expect(e.code).toBe("SchemaInvalid");
      expect(e.message).toBe("Updated on must be a date.");
    }
  });

  it("compares a serial date cell as a LocalDate in expected", () => {
    const d = makeDoc();
    const row = d.tables.main[1] ?? [];
    row[3] = localDateToSerial("2026-03-01");
    const r = updateCells(
      d,
      ACME,
      { Notes: "ok" },
      { "Added on": "2026-03-01" },
    );
    expect(r.doc.tables.main[1]?.[5]).toBe("ok");
  });

  it("a __proto__ header is an ordinary key in a conflict's current values", () => {
    const doc = makeDoc();
    doc.tables.main[0]?.push("__proto__");
    doc.tables.main[1]?.push("sheet");
    const expected = JSON.parse('{"__proto__": "old"}') as Record<
      string,
      string
    >;
    const e = err(() => updateCells(doc, ACME, { Notes: "z" }, expected));
    expect(e.code).toBe("Conflict");
    expect(Object.hasOwn(e.current ?? {}, "__proto__")).toBe(true);
    expect(Object.getOwnPropertyDescriptor(e.current, "__proto__")?.value).toBe(
      "sheet",
    );
  });

  it("conflict reports current values by header", () => {
    const e = err(() =>
      updateCells(
        makeDoc(),
        ACME,
        { Notes: "z" },
        { Notes: "old", "Foo (2)": "b", "Updated on": "2026-03-05" },
      ),
    );
    expect(e.code).toBe("Conflict");
    expect(e.current).toEqual({
      Notes: "n1",
      "Foo (2)": "b",
      "Updated on": "2026-03-05",
    });
  });

  it("refuses a formula cell", () => {
    const e = err(() =>
      updateCells(makeDoc("single", ["1:5"]), ACME, { Notes: "z" }, {}),
    );
    expect(e.code).toBe("FormulaCell");
    expect(e.message).toBe("This cell holds a formula in the sheet.");
  });

  it("refuses a typed cell and still edits another cell of the row", () => {
    const doc = { ...makeDoc(), typed: new Map([["1:6", "12/31/2026"]]) };
    const e = err(() => updateCells(doc, ACME, { Foo: "z", Notes: "n" }, {}));
    expect(e.code).toBe("TypedCell");
    expect(e.message).toBe(
      "This cell holds a number or a date in the sheet. Edit it there.",
    );
    const ok = updateCells(doc, ACME, { Notes: "z" }, {});
    expect(ok.edits).toHaveLength(1);
    expect(ok.doc.tables.main[1]?.[5]).toBe("z");
  });

  it("refuses a formula cell that is also typed", () => {
    const doc = {
      ...makeDoc("single", ["1:6"]),
      typed: new Map([["1:6", "12/31/2026"]]),
    };
    const e = err(() => updateCells(doc, ACME, { Foo: "z" }, {}));
    expect(e.code).toBe("FormulaCell");
    expect(e.message).toBe("This cell holds a formula in the sheet.");
  });

  it("refuses a typed cell before the Conflict check, and a formula cell before a typed one", () => {
    const typed = { ...makeDoc(), typed: new Map([["1:6", "12/31/2026"]]) };
    const stale = err(() =>
      updateCells(typed, ACME, { Foo: "z" }, { Foo: "stale" }),
    );
    expect(stale.code).toBe("TypedCell");
    const formula = {
      ...makeDoc("single", ["1:6"]),
      typed: new Map([["1:6", "12/31/2026"]]),
    };
    expect(
      err(() => updateCells(formula, ACME, { Foo: "z" }, { Foo: "stale" }))
        .code,
    ).toBe("FormulaCell");
    const plain = makeDoc("single", ["1:6"]);
    expect(
      err(() => updateCells(plain, ACME, { Foo: "z" }, { Foo: "stale" })).code,
    ).toBe("FormulaCell");
  });

  it("compares expected on a typed cell with the display text", () => {
    const doc = { ...makeDoc(), typed: new Map([["1:6", " 12/31/2026 "]]) };
    (doc.tables.main[1] as Cell[])[6] = 46372;
    expect(
      updateCells(doc, ACME, { Notes: "z" }, { Foo: "12/31/2026" }).edits,
    ).toHaveLength(1);
    const e = err(() =>
      updateCells(doc, ACME, { Notes: "z" }, { Foo: "46372" }),
    );
    expect(e.code).toBe("Conflict");
    expect(e.current).toEqual({ Foo: "12/31/2026" });
  });

  it("refuses an empty Company", () => {
    const e = err(() => updateCells(makeDoc(), ACME, { Company: " " }, {}));
    expect(e.code).toBe("SchemaInvalid");
    expect(e.message).toBe("Company cannot be empty.");
  });

  it("edits Notes of a row whose Company is blank", () => {
    const doc = makeDoc();
    doc.tables.main.push([
      "",
      "Engineer",
      "Saved",
      "",
      "2026-03-03",
      "",
      "",
      "",
    ]);
    const blank = { key: rowKey("", "Engineer"), rowNumber: 4 };
    const r = updateCells(doc, blank, { Notes: "x" }, { Notes: "" });
    expect(r.edits).toEqual([
      { rowIndex: 3, columnIndex: 5, value: "x", isDate: false },
    ]);
    expect(r.doc.tables.main[3]?.[5]).toBe("x");
  });

  it("still refuses setting Company to blank", () => {
    const e = err(() => updateCells(makeDoc(), ACME, { Company: "" }, {}));
    expect(e.message).toBe("Company cannot be empty.");
  });

  it("refuses a duplicate key", () => {
    const e = err(() =>
      updateCells(makeDoc(), ACME, { Company: "Globex", Title: "Dev" }, {}),
    );
    expect(e.code).toBe("Duplicate");
    expect(e.message).toBe("This job is already in the tracker.");
  });

  it("compares expected values after trimming whitespace", () => {
    const r = updateCells(
      makeDoc(),
      ACME,
      { Notes: "z" },
      { Company: "  Acme  " },
    );
    expect(r.edits).toEqual([
      { rowIndex: 1, columnIndex: 5, value: "z", isDate: false },
    ]);
    expect(r.ref).toEqual(ACME);
  });

  it("accepts a case-only Company change and keeps the folded key", () => {
    const r = updateCells(makeDoc(), ACME, { Company: "ACME" }, {});
    expect(r.ref).toEqual(ACME);
    expect(r.doc.tables.main[1]?.[0]).toBe("ACME");
  });

  it('edits a user column literally named "Status (2)" and still refuses "Status"', () => {
    const d = makeDoc();
    (d.tables.main[0] as string[]).push("Status (2)");
    const r = updateCells(d, ACME, { "Status (2)": "x" }, {});
    expect(r.edits).toEqual([
      { rowIndex: 1, columnIndex: 8, value: "x", isDate: false },
    ]);
    expect(r.doc.tables.main[1]?.[8]).toBe("x");
    expect(code(() => updateCells(d, ACME, { Status: "x" }, {}))).toBe(
      "SchemaInvalid",
    );
  });

  it("returns the new key after a Title change", () => {
    const r = updateCells(makeDoc(), ACME, { Title: "Staff" }, {});
    expect(r.ref).toEqual({ key: rowKey("Acme", "Staff"), rowNumber: 2 });
    expect(parseDocument(r.doc).rows[0]?.title).toBe("Staff");
  });
});

describe("undoStatus", () => {
  it("restore writes the previous cell and Updated on", () => {
    const r = undoStatus(
      makeDoc(),
      ACME,
      { kind: "restore", previousCell: "Saved" },
      "2026-03-01",
      ["Applied"],
    );
    expect(r.doc.tables.main[1]?.slice(2, 5)).toEqual([
      "Saved",
      "2026-03-01",
      "2026-03-01",
    ]);
    expect(r.edits).toHaveLength(2);
    expect(r.ref).toEqual(ACME);
  });

  it.each([", ", "; ", "\n", ",", ";\r\n"])(
    "removeLast drops the label and its separator (%j)",
    (sep) => {
      const d = makeDoc("history");
      (d.tables.main[1] as string[])[2] = `Saved${sep}Applied`;
      const r = undoStatus(
        d,
        ACME,
        { kind: "removeLast", label: "Applied" },
        "",
        ["Saved", "Applied"],
      );
      expect(r.doc.tables.main[1]?.[2]).toBe("Saved");
      const one = makeDoc("history");
      (one.tables.main[1] as string[])[2] = "Applied";
      expect(
        undoStatus(one, ACME, { kind: "removeLast", label: "Applied" }, "", [
          "Applied",
        ]).doc.tables.main[1]?.[2],
      ).toBe("");
    },
  );

  it('clears Updated on when given ""', () => {
    const r = undoStatus(
      makeDoc(),
      ACME,
      { kind: "restore", previousCell: "Saved" },
      "",
      ["Applied"],
    );
    expect(r.doc.tables.main[1]?.[4]).toBe("");
  });

  it("conflicts when the chain moved on", () => {
    const e = err(() =>
      undoStatus(
        makeDoc(),
        ACME,
        { kind: "restore", previousCell: "Saved" },
        "",
        ["Interview"],
      ),
    );
    expect(e.code).toBe("Conflict");
    expect(e.current).toEqual({ Status: "Applied" });
  });

  it.each<[string, string[][], boolean]>([
    ["takes back the status the move added", [["Phone screen", ""]], true],
    [
      "leaves a status that is no longer the last",
      [
        ["Phone screen", ""],
        ["Call", ""],
      ],
      false,
    ],
  ])("%s (any-status HLD §3.3)", (_, rows, emptied) => {
    const d = makeDoc();
    d.tables.statuses = [["Label", "Category"], ...rows];
    (d.tables.main[1] as string[])[2] = "Phone screen";
    const r = undoStatus(
      d,
      ACME,
      { kind: "restore", previousCell: "Applied" },
      "",
      ["Phone screen"],
      { label: "Phone screen", category: "" },
    );
    expect(r.emptied).toBe(emptied);
    expect(r.doc.tables.statuses[1]).toEqual(
      emptied ? ["", ""] : ["Phone screen", ""],
    );
    // Only main-tab cells are listed as edits.
    expect(r.edits).toHaveLength(2);
  });

  it("leaves the list alone when the move added nothing", () => {
    const d = makeDoc();
    const r = undoStatus(
      d,
      ACME,
      { kind: "restore", previousCell: "Saved" },
      "",
      ["Applied"],
    );
    expect(r.emptied).toBe(false);
    expect(r.doc.tables.statuses).toEqual(d.tables.statuses);
  });
});
