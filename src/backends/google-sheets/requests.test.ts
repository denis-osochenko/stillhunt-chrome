import { describe, expect, it } from "vitest";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { localDateToSerial } from "@/tracker/dates";
import { SEED_LABELS as P } from "@/tracker/labels";
import {
  createSpreadsheetBody,
  insertRowRequests,
  updateRowCellsRequests,
  writeRowsRequest,
  writeTextCellRequest,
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

describe("createSpreadsheetBody", () => {
  it("builds five sheets", () => {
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
      "My details",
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

describe("createSpreadsheetBody Categories tab", () => {
  it("has 5 sheets, the 3rd titled Categories: names only, default fills, no hex text", () => {
    const body = createSpreadsheetBody("T", [], []) as {
      sheets: Array<{
        properties: { title: string };
        data: Array<{ rowData: Array<{ values: object[] }> }>;
      }>;
    };
    expect(body.sheets).toHaveLength(5);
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

describe("createSpreadsheetBody My details tab", () => {
  it("is the last sheet: a styled header, the six predefined names and empty values formatted as plain text", () => {
    const body = createSpreadsheetBody("T", [], []) as {
      sheets: Array<{
        properties: { title: string; gridProperties?: object };
        data: Array<{ rowData: Array<{ values: Any[] }> }>;
      }>;
    };
    const tab = body.sheets[4];
    expect(tab?.properties).toEqual({
      title: "My details",
      gridProperties: { frozenRowCount: 1 },
    });
    const rows = tab?.data[0]?.rowData ?? [];
    expect(rows.map((r) => r.values[0].userEnteredValue?.stringValue)).toEqual([
      "Name",
      "Full name",
      "Email",
      "Phone",
      "LinkedIn",
      "GitHub",
      "Website",
    ]);
    expect(rows[0]?.values[1]).toMatchObject({
      userEnteredValue: { stringValue: "Value" },
      userEnteredFormat: { textFormat: { bold: true } },
    });
    for (const row of rows.slice(1))
      expect(row.values[1]).toEqual({
        userEnteredFormat: { numberFormat: { type: "TEXT" } },
      });
  });
});

describe("writeTextCellRequest", () => {
  it("writes one cell as a string with the plain-text format", () => {
    expect(writeTextCellRequest(7, 3, 1, "+48 555")).toEqual({
      updateCells: {
        start: { sheetId: 7, rowIndex: 3, columnIndex: 1 },
        rows: [
          {
            values: [
              {
                userEnteredValue: { stringValue: "+48 555" },
                userEnteredFormat: { numberFormat: { type: "TEXT" } },
              },
            ],
          },
        ],
        fields: "userEnteredValue,userEnteredFormat.numberFormat",
      },
    });
  });

  it("an empty value clears the cell and keeps it plain text", () => {
    const req = writeTextCellRequest(7, 3, 1, "") as Any;
    expect(req.updateCells.rows[0].values[0]).toEqual({
      userEnteredFormat: { numberFormat: { type: "TEXT" } },
    });
  });
});
