import { describe, expect, it } from "vitest";
import { must } from "../../../test/helpers/must";
import { SEED_CATEGORIES } from "../../tracker/categories";
import { ruleSpecs } from "../../tracker/colors";
import { STANDARD_COLUMNS } from "../../tracker/columns";
import { localDateToSerial } from "../../tracker/dates";
import { localizeFormula, ruleFormula } from "../../tracker/formulas";
import { SEED_LABELS as P } from "../../tracker/labels";
import {
  CATEGORY_VALIDATION_RANGE,
  categoryFillRequests,
  categoryValidationRequest,
  conditionalFormatRequests,
  createSpreadsheetBody,
  dropdownSource,
  headerStyleRequests,
  insertRowRequests,
  isDriftedValidation,
  isOurValidation,
  ourValidationRow,
  STATUS_VALIDATION_RANGE,
  statusValidationRequest,
  updateRowCellsRequests,
  writeRowsRequest,
} from "./requests";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

describe("insertRowRequests", () => {
  it("inserts at row index 1 without inheriting and writes a date as a serial", () => {
    const serial = localDateToSerial("2026-11-19");
    expect(serial).toBe(46345);
    const all = insertRowRequests(
      7,
      ["Acme", "Dev", serial, null, true],
      [2, 3],
    ) as Any[];
    const [ins, upd, fmt] = all;
    expect(all).toHaveLength(3);
    expect(ins.insertDimension).toEqual({
      range: { sheetId: 7, dimension: "ROWS", startIndex: 1, endIndex: 2 },
      inheritFromBefore: false,
    });
    expect(upd.updateCells.start).toEqual({
      sheetId: 7,
      rowIndex: 1,
      columnIndex: 0,
    });
    // Values only: inherited number formats on other cells are kept (M5).
    expect(upd.updateCells.fields).toBe("userEnteredValue");
    expect(upd.updateCells.rows[0].values).toEqual([
      { userEnteredValue: { stringValue: "Acme" } },
      { userEnteredValue: { stringValue: "Dev" } },
      { userEnteredValue: { numberValue: 46345 } },
      {},
      { userEnteredValue: { boolValue: true } },
    ]);
    // The date format goes only on date cells that have a value (col 3 is empty).
    expect(fmt.updateCells).toEqual({
      start: { sheetId: 7, rowIndex: 1, columnIndex: 2 },
      rows: [
        {
          values: [
            {
              userEnteredFormat: {
                numberFormat: { type: "DATE", pattern: "yyyy-mm-dd" },
              },
            },
          ],
        },
      ],
      fields: "userEnteredFormat.numberFormat",
    });
  });
});

describe("writeRowsRequest", () => {
  it("writes a block of plain values with a userEnteredValue mask", () => {
    expect(
      writeRowsRequest(3, 1, 2, [
        ["Key", ""],
        ["Status mode", 5],
      ]),
    ).toEqual({
      updateCells: {
        start: { sheetId: 3, rowIndex: 1, columnIndex: 2 },
        rows: [
          { values: [{ userEnteredValue: { stringValue: "Key" } }, {}] },
          {
            values: [
              { userEnteredValue: { stringValue: "Status mode" } },
              { userEnteredValue: { numberValue: 5 } },
            ],
          },
        ],
        fields: "userEnteredValue",
      },
    });
  });
});

describe("updateRowCellsRequests", () => {
  it("clearing a date cell keeps its number format", () => {
    const [r] = updateRowCellsRequests(1, 4, [
      { col: 6, value: "", date: true },
    ]) as Any[];
    expect(r.updateCells.fields).toBe("userEnteredValue");
    expect(r.updateCells.rows[0].values).toEqual([{}]);
  });

  it("writes one cell per change with matching field masks", () => {
    const r = updateRowCellsRequests(1, 4, [
      { col: 3, value: "Applied" },
      { col: 6, value: 46345, date: true },
    ]) as Any[];
    expect(r[0].updateCells.start).toEqual({
      sheetId: 1,
      rowIndex: 4,
      columnIndex: 3,
    });
    expect(r[0].updateCells.fields).toBe("userEnteredValue");
    expect(r[1].updateCells.fields).toBe(
      "userEnteredValue,userEnteredFormat.numberFormat",
    );
  });
});

describe("conditionalFormatRequests", () => {
  const specs = ruleSpecs(P, SEED_CATEGORIES);
  const ours = ruleFormula(must(specs[0]), "E");
  it("deletes ours by descending index, keeps user rules, adds in priority order", () => {
    const r = conditionalFormatRequests(5, 4, 9, specs, [
      { index: 1, formula: "=" + ours },
      { index: 2, formula: '=$E1="Rejected"' },
      { index: 3, formula: "=" + ours },
    ]) as Any[];
    expect(r.slice(0, 2)).toEqual([
      { deleteConditionalFormatRule: { sheetId: 5, index: 3 } },
      { deleteConditionalFormatRule: { sheetId: 5, index: 1 } },
    ]);
    expect(r).toHaveLength(2 + specs.length);
    r.slice(2).forEach((a: Any, i: number) =>
      expect(a.addConditionalFormatRule.index).toBe(i),
    );
    // Every rule stops at the last header column (M3).
    for (const a of r.slice(2))
      expect(a.addConditionalFormatRule.rule.ranges[0]).toEqual({
        sheetId: 5,
        startRowIndex: 0,
        startColumnIndex: 0,
        endColumnIndex: 9,
      });
    const first = r[2].addConditionalFormatRule.rule;
    expect(first.booleanRule.condition).toEqual({
      type: "CUSTOM_FORMULA",
      values: [{ userEnteredValue: "=" + ours }],
    });
    const bg = first.booleanRule.format.backgroundColor;
    expect(bg.red).toBeCloseTo(0xb6 / 255);
    expect(bg.green).toBeCloseTo(0xd7 / 255);
    expect(bg.blue).toBeCloseTo(0xa8 / 255);
  });

  it("writes formulas with the given argument separator", () => {
    const r = conditionalFormatRequests(5, 4, 9, specs, [], ";") as Any[];
    const value: string =
      r[0].addConditionalFormatRule.rule.booleanRule.condition.values[0]
        .userEnteredValue;
    expect(value).toBe(localizeFormula("=" + ours, ";"));
    expect(value).toContain("ROW()>1;");
  });
});

describe("statusValidationRequest", () => {
  const rule = {
    condition: {
      type: "ONE_OF_RANGE",
      values: [{ userEnteredValue: "=Statuses!$A$2:$A" }],
    },
    strict: false,
    showCustomUi: true,
  };
  it("equals the D2 rule and clears without a rule", () => {
    expect(statusValidationRequest(2, 4, true)).toEqual({
      setDataValidation: {
        range: {
          sheetId: 2,
          startRowIndex: 1,
          startColumnIndex: 4,
          endColumnIndex: 5,
        },
        rule,
      },
    });
    expect(statusValidationRequest(2, 4, false)).toEqual({
      setDataValidation: {
        range: {
          sheetId: 2,
          startRowIndex: 1,
          startColumnIndex: 4,
          endColumnIndex: 5,
        },
      },
    });
  });
  it("isOurValidation", () => {
    expect(isOurValidation(rule)).toBe(true);
    const noStrict = { condition: rule.condition, showCustomUi: true };
    expect(isOurValidation(noStrict)).toBe(true);
    expect(isOurValidation({ ...rule, strict: true })).toBe(false);
    expect(isOurValidation({ ...rule, showCustomUi: false })).toBe(false);
    expect(
      isOurValidation({
        ...rule,
        condition: {
          ...rule.condition,
          values: [{ userEnteredValue: "=Other!$A$2:$A" }],
        },
      }),
    ).toBe(false);
    expect(isOurValidation({ condition: { type: "BOOLEAN" } })).toBe(false);
    expect(isOurValidation({ ...rule, inputMessage: "pick" })).toBe(false);
  });
  const withRange = (range: string) => ({
    ...rule,
    condition: { ...rule.condition, values: [{ userEnteredValue: range }] },
  });
  it("isOurValidation accepts our rule at any start row (Sheets shifts it)", () => {
    expect(isOurValidation(withRange("=Statuses!$A$3:$A"))).toBe(true);
    expect(isOurValidation(withRange("=Categories!$A$2:$A"))).toBe(false);
    expect(isOurValidation(withRange("=Statuses!$A$2:$A$9"))).toBe(false);
    expect(isOurValidation(withRange("=Statuses!$B$2:$B"))).toBe(false);
  });
  it("ourValidationRow reads the start row of the named source only", () => {
    expect(ourValidationRow(rule, "Statuses")).toBe(2);
    expect(
      ourValidationRow(withRange("=Categories!$A$3:$A"), "Categories"),
    ).toBe(3);
    expect(
      ourValidationRow(withRange("=Categories!$A$3:$A"), "Statuses"),
    ).toBeNull();
    expect(
      ourValidationRow(
        { ...withRange("=Categories!$A$3:$A"), strict: true },
        "Categories",
      ),
    ).toBeNull();
  });
  it("isDriftedValidation: only our rule off row 2", () => {
    expect(isDriftedValidation(null, "Statuses")).toBe(false);
    expect(isDriftedValidation(rule, "Statuses")).toBe(false);
    expect(
      isDriftedValidation(withRange("=Statuses!$A$3:$A"), "Statuses"),
    ).toBe(true);
    expect(
      isDriftedValidation(withRange("=Categories!$A$3:$A"), "Categories"),
    ).toBe(true);
    expect(
      isDriftedValidation(withRange("=Categories!$A$2:$A"), "Categories"),
    ).toBe(false);
    expect(
      isDriftedValidation(
        { ...withRange("=Statuses!$A$3:$A"), strict: true },
        "Statuses",
      ),
    ).toBe(false);
  });
});

describe("createSpreadsheetBody", () => {
  it("builds four sheets", () => {
    const b = createSpreadsheetBody(
      "Jobs",
      [...P],
      [
        ["Key", "Value"],
        ["statusMode", "single"],
      ],
    ) as Any;
    expect(b.properties).toEqual({ title: "Jobs" });
    expect(b.sheets.map((s: Any) => s.properties.title)).toEqual([
      "Tracker",
      "Statuses",
      "Categories",
      "Settings",
    ]);
    expect(b.sheets[0].properties.gridProperties).toEqual({
      frozenRowCount: 1,
    });
    expect(b.sheets[0].data[0].rowData[0].values[0]).toMatchObject({
      userEnteredValue: { stringValue: "Company" },
    });
    expect(
      b.sheets[1].data[0].rowData[0].values.map(
        (v: Any) => v.userEnteredValue.stringValue,
      ),
    ).toEqual(["Label", "Category"]);
    expect(b.sheets[3].data[0].rowData[1].values[1]).toEqual({
      userEnteredValue: { stringValue: "single" },
    });
  });

  it("puts a basic filter over the standard columns on Tracker", () => {
    const b = createSpreadsheetBody(
      "Jobs",
      [...P],
      [
        ["Key", "Value"],
        ["statusMode", "single"],
      ],
    ) as Any;
    expect(b.sheets[0].properties.sheetId).toBe(0);
    expect(b.sheets[0].basicFilter).toEqual({
      range: {
        sheetId: 0,
        startRowIndex: 0,
        startColumnIndex: 0,
        endColumnIndex: STANDARD_COLUMNS.length,
      },
    });
    for (const s of b.sheets.slice(1)) {
      expect(s.basicFilter).toBeUndefined();
      expect(s.properties.sheetId).toBeUndefined();
    }
  });
});

describe("categoryFillRequests", () => {
  const rgb = (n: number) => ({
    red: ((n >> 16) & 255) / 255,
    green: ((n >> 8) & 255) / 255,
    blue: (n & 255) / 255,
  });

  it("paints column B from row 2 in table order; null leaves the cell without a fill", () => {
    const [req] = categoryFillRequests(7, SEED_CATEGORIES) as Array<{
      updateCells: { start: object; rows: object[]; fields: string };
    }>;
    expect(req?.updateCells.start).toEqual({
      sheetId: 7,
      rowIndex: 1,
      columnIndex: 1,
    });
    expect(req?.updateCells.fields).toBe("userEnteredFormat.backgroundColor");
    expect(req?.updateCells.rows).toEqual([
      { values: [{ userEnteredFormat: { backgroundColor: rgb(0xb6d7a8) } }] },
      { values: [{ userEnteredFormat: { backgroundColor: rgb(0xfff2cc) } }] },
      { values: [{}] },
      { values: [{ userEnteredFormat: { backgroundColor: rgb(0xd9ead3) } }] },
      { values: [{ userEnteredFormat: { backgroundColor: rgb(0xe8eaed) } }] },
    ]);
  });

  it("an empty list gives no request", () => {
    expect(categoryFillRequests(1, [])).toEqual([]);
  });
});

describe("createSpreadsheetBody Categories tab", () => {
  it("has 4 sheets, the 3rd titled Categories: names only, default fills, no hex text", () => {
    const body = createSpreadsheetBody("T", [], []) as {
      sheets: Array<{
        properties: { title: string };
        data: Array<{ rowData: Array<{ values: object[] }> }>;
      }>;
    };
    expect(body.sheets).toHaveLength(4);
    const cats = body.sheets[2];
    expect(cats?.properties.title).toBe("Categories");
    const rows = cats?.data[0]?.rowData ?? [];
    expect(rows).toHaveLength(6);
    expect(rows[4]?.values[0]).toMatchObject({
      userEnteredValue: { stringValue: "In progress" },
    });
    expect(rows[4]?.values[1]).toEqual({
      userEnteredFormat: {
        backgroundColor: {
          red: 0xd9 / 255,
          green: 0xea / 255,
          blue: 0xd3 / 255,
        },
      },
    });
    expect(rows[1]?.values[1]).toEqual({
      userEnteredFormat: {
        backgroundColor: {
          red: 0xb6 / 255,
          green: 0xd7 / 255,
          blue: 0xa8 / 255,
        },
      },
    });
    expect(rows[3]?.values[1]).toEqual({});
    expect(rows[3]?.values[0]).not.toHaveProperty("userEnteredFormat");
    expect(rows[0]?.values).toHaveLength(3);
    expect(rows[1]?.values[2]).toMatchObject({
      userEnteredValue: {
        stringValue: "Got an offer, or accepted one. Congrats!",
      },
    });
    expect(JSON.stringify(rows.slice(1).map((r) => r.values[1]))).not.toContain(
      "stringValue",
    );
  });
});

const GREY = { red: 0xf1 / 255, green: 0xf3 / 255, blue: 0xf4 / 255 };

describe("template order and header style", () => {
  const body = createSpreadsheetBody("T", P, [
    ["Key", "Value"],
    ["Status mode", "single"],
  ]) as Any;

  it("styles row 1 of every tab: bold, grey fill, solid bottom border, frozen", () => {
    for (const sheet of body.sheets) {
      expect(sheet.properties.gridProperties).toEqual({ frozenRowCount: 1 });
      const header = sheet.data[0].rowData[0].values;
      expect(header.length).toBeGreaterThan(0);
      for (const cell of header) {
        expect(cell.userEnteredFormat).toEqual({
          textFormat: { bold: true },
          backgroundColor: GREY,
          borders: { bottom: { style: "SOLID" } },
        });
      }
    }
  });
});

describe("dropdownSource", () => {
  it("is column A of the tab from the first data row, or the given row", () => {
    expect(dropdownSource("Statuses")).toBe("=Statuses!$A$2:$A");
    expect(dropdownSource("Categories", 3)).toBe("=Categories!$A$3:$A");
    expect(STATUS_VALIDATION_RANGE).toBe("=Statuses!$A$2:$A");
  });
  it("round-trips through ourValidationRow, also for a title with spaces", () => {
    const at = (title: string, row: number) => ({
      condition: {
        type: "ONE_OF_RANGE",
        values: [{ userEnteredValue: dropdownSource(title, row) }],
      },
      showCustomUi: true,
    });
    expect(ourValidationRow(at("My tab", 4), "My tab")).toBe(4);
    expect(ourValidationRow(at("My tab", 4), "My")).toBeNull();
  });
});

describe("categoryValidationRequest", () => {
  it("is a non-strict dropdown on column B from row 2 over the Categories names", () => {
    expect(CATEGORY_VALIDATION_RANGE).toBe("=Categories!$A$2:$A");
    expect(categoryValidationRequest(7)).toEqual({
      setDataValidation: {
        range: {
          sheetId: 7,
          startRowIndex: 1,
          startColumnIndex: 1,
          endColumnIndex: 2,
        },
        rule: {
          condition: {
            type: "ONE_OF_RANGE",
            values: [{ userEnteredValue: "=Categories!$A$2:$A" }],
          },
          strict: false,
          showCustomUi: true,
        },
      },
    });
  });
});

describe("headerStyleRequests", () => {
  it("styles row 1 over the width and freezes it", () => {
    expect(headerStyleRequests(5, 3)).toEqual([
      {
        repeatCell: {
          range: {
            sheetId: 5,
            startRowIndex: 0,
            endRowIndex: 1,
            startColumnIndex: 0,
            endColumnIndex: 3,
          },
          cell: {
            userEnteredFormat: {
              textFormat: { bold: true },
              backgroundColor: GREY,
              borders: { bottom: { style: "SOLID" } },
            },
          },
          fields:
            "userEnteredFormat.textFormat.bold,userEnteredFormat.backgroundColor,userEnteredFormat.borders.bottom",
        },
      },
      {
        updateSheetProperties: {
          properties: { sheetId: 5, gridProperties: { frozenRowCount: 1 } },
          fields: "gridProperties.frozenRowCount",
        },
      },
    ]);
  });
});
