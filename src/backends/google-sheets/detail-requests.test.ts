import { describe, expect, it } from "vitest";
import { seedDetailsTable } from "@/tracker/details";
import {
  deleteDetailRowRequest,
  detailsSheet,
  insertDetailRowRequest,
  TEXT_FORMAT,
  textCell,
  writeDetailCellsRequest,
  writeOwnCellsRequest,
} from "./detail-requests";
import { headerFormat } from "./requests";

describe("textCell", () => {
  it("writes a string value in a TEXT cell", () => {
    expect(TEXT_FORMAT).toEqual({ type: "TEXT" });
    expect(textCell("+48 555 010 199")).toEqual({
      userEnteredValue: { stringValue: "+48 555 010 199" },
      userEnteredFormat: { numberFormat: { type: "TEXT" } },
    });
  });

  it("leaves the value out for an empty string, keeping the format", () => {
    expect(textCell("")).toEqual({
      userEnteredFormat: { numberFormat: { type: "TEXT" } },
    });
  });
});

describe("detail row requests", () => {
  it("writes text cells from a position, value and number format only", () => {
    expect(writeDetailCellsRequest(7, 3, 1, ["=1+1"])).toEqual({
      updateCells: {
        start: { sheetId: 7, rowIndex: 3, columnIndex: 1 },
        rows: [{ values: [textCell("=1+1")] }],
        fields: "userEnteredValue,userEnteredFormat.numberFormat",
      },
    });
  });

  it("writes the user's own cells back as they were stored, or their value when that is all there is", () => {
    const source = { userEnteredValue: { formulaValue: "=1" }, note: "n" };
    expect(
      writeOwnCellsRequest(7, 3, 2, [{ value: "1", source }, { value: "x" }]),
    ).toEqual({
      updateCells: {
        start: { sheetId: 7, rowIndex: 3, columnIndex: 2 },
        rows: [{ values: [source, textCell("x")] }],
        fields:
          "userEnteredValue,userEnteredFormat,textFormatRuns,dataValidation,note",
      },
    });
  });

  it("inserts a row, not inheriting the header's style below it", () => {
    expect(insertDetailRowRequest(7, 1)).toEqual({
      insertDimension: {
        range: { sheetId: 7, dimension: "ROWS", startIndex: 1, endIndex: 2 },
        inheritFromBefore: false,
      },
    });
    expect(insertDetailRowRequest(7, 4)).toMatchObject({
      insertDimension: { inheritFromBefore: true },
    });
  });

  it("deletes one row", () => {
    expect(deleteDetailRowRequest(7, 3)).toEqual({
      deleteDimension: {
        range: { sheetId: 7, dimension: "ROWS", startIndex: 3, endIndex: 4 },
      },
    });
  });
});

describe("detailsSheet", () => {
  it("is My details with a frozen, styled text header and text seed rows", () => {
    const [, ...seed] = seedDetailsTable();
    const header = (value: string) => ({
      userEnteredValue: { stringValue: value },
      userEnteredFormat: { ...headerFormat(), numberFormat: TEXT_FORMAT },
    });
    expect(detailsSheet()).toEqual({
      properties: {
        title: "My details",
        gridProperties: { frozenRowCount: 1 },
      },
      data: [
        {
          startRow: 0,
          startColumn: 0,
          rowData: [
            { values: [header("Name"), header("Value")] },
            ...seed.map((r) => ({ values: r.map(textCell) })),
          ],
        },
      ],
    });
  });
});
