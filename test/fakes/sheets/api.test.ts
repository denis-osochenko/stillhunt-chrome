import { describe, expect, it } from "vitest";
import { createFakeSheetsApi, type FakeSheetsApi } from "./api";

const TITLE = "My details";
const ROW =
  "sheets(data(rowData(values(userEnteredValue,userEnteredFormat,note,textFormatRuns,dataValidation))))";
const ROW_WRITE =
  "userEnteredValue,userEnteredFormat,note,textFormatRuns,dataValidation";
const TEXT = { type: "TEXT", pattern: "@" };

const seeded = (): FakeSheetsApi =>
  createFakeSheetsApi({
    main: [["Company", "Title"]],
    details: [
      ["Name", "Value", "Extra"],
      ["a", "1", "x"],
      ["b", "2", "y"],
      ["c", "3"],
    ],
  });

async function call(
  api: FakeSheetsApi,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  const res = await api.fetch(`https://sheets.googleapis.com/v4/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: "Bearer t" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json() };
}

const update = (api: FakeSheetsApi, ...requests: unknown[]) =>
  call(api, `spreadsheets/${api.spreadsheetId}:batchUpdate`, { requests });

const rows = (
  api: FakeSheetsApi,
  kind: "insertDimension" | "deleteDimension",
  startIndex: number,
  endIndex: number,
  inheritFromBefore?: boolean,
) => ({
  [kind]: {
    range: {
      sheetId: api.sheetId(TITLE),
      dimension: "ROWS",
      startIndex,
      endIndex,
    },
    ...(inheritFromBefore === undefined ? {} : { inheritFromBefore }),
  },
});

const readRow = (api: FakeSheetsApi, n: number) =>
  call(
    api,
    `spreadsheets/${api.spreadsheetId}?ranges=${encodeURIComponent(`'${TITLE}'!${n}:${n}`)}&fields=${encodeURIComponent(ROW)}`,
  );

describe("fake Sheets API: the details tab", () => {
  it("serves the seeded tab with a frozen header", () => {
    const api = seeded();
    expect(api.sheetTitles()).toContain(TITLE);
    expect(api.tables().details?.[1]).toEqual(["a", "1", "x"]);
    expect(api.headerStyle(TITLE).frozenRows).toBe(1);
  });

  it("reads one row with everything its cells hold", async () => {
    const api = seeded();
    api.setCell(TITLE, 1, 2, {
      note: "n",
      format: { numberFormat: TEXT, textFormat: { italic: true } },
      textFormatRuns: [{ startIndex: 0 }],
      dataValidation: { strict: true },
    });
    api.setCell(TITLE, 1, 1, { formula: '="1"' });
    const r = await readRow(api, 2);
    expect(r.body).toEqual({
      sheets: [
        {
          data: [
            {
              rowData: [
                {
                  values: [
                    { userEnteredValue: { stringValue: "a" } },
                    { userEnteredValue: { formulaValue: '="1"' } },
                    {
                      userEnteredValue: { stringValue: "x" },
                      userEnteredFormat: {
                        numberFormat: TEXT,
                        textFormat: { italic: true },
                      },
                      note: "n",
                      textFormatRuns: [{ startIndex: 0 }],
                      dataValidation: { strict: true },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
  });

  it("moves formulas, notes, shown text, fills and formats with their rows", async () => {
    const api = seeded();
    api.setCell(TITLE, 2, 1, { formula: "=2", note: "n", shown: "two" });
    api.setFill(TITLE, 2, 0, "#FF0000");
    await update(api, rows(api, "insertDimension", 1, 2, false));
    const moved = () => ({
      cells: api.cells(TITLE)[3],
      fill: api.fills(TITLE, 0)[2],
    });
    const full = {
      cells: [
        {
          userEnteredValue: { stringValue: "b" },
          userEnteredFormat: { backgroundColor: { red: 1 } },
        },
        { userEnteredValue: { formulaValue: "=2" }, note: "n" },
        { userEnteredValue: { stringValue: "y" } },
      ],
      fill: "#FF0000",
    };
    expect(moved()).toEqual(full);
    await update(api, rows(api, "deleteDimension", 1, 2));
    expect(api.cells(TITLE)[2]).toEqual(full.cells);
    expect(api.cells(TITLE)).toHaveLength(4);
  });

  it("writes a row back whole, the formula computing as before", async () => {
    const api = seeded();
    api.setCell(TITLE, 2, 1, { formula: "=2", note: "n" });
    const before = api.cells(TITLE)[2];
    await update(api, rows(api, "deleteDimension", 2, 3));
    expect(api.tables().details?.[2]).toEqual(["c", "3"]);
    await update(api, rows(api, "insertDimension", 2, 3, true), {
      updateCells: {
        start: { sheetId: api.sheetId(TITLE), rowIndex: 2, columnIndex: 0 },
        rows: [{ values: before }],
        fields: ROW_WRITE,
      },
    });
    expect(api.cells(TITLE)[2]).toEqual(before);
    expect(api.tables().details?.[2]).toEqual(["b", "2", "y"]);
  });

  it("refuses to delete every row that is not frozen", async () => {
    const api = seeded();
    api.setGrid(TITLE, { rows: 4 });
    const all = await update(api, rows(api, "deleteDimension", 1, 4));
    expect(all.status).toBe(400);
    expect(api.tables().details).toHaveLength(4);
    api.setGrid(TITLE, { rows: 2 });
    const last = await update(api, rows(api, "deleteDimension", 1, 2));
    expect(last.status).toBe(400);
    api.setGrid(TITLE, { rows: 4 });
    expect((await update(api, rows(api, "deleteDimension", 1, 3))).status).toBe(
      200,
    );
  });

  it("refuses an insert with nothing to inherit from", async () => {
    const api = seeded();
    api.setGrid(TITLE, { rows: 4 });
    expect(
      (await update(api, rows(api, "insertDimension", 4, 5, false))).status,
    ).toBe(400);
    expect(
      (await update(api, rows(api, "insertDimension", 4, 5, true))).status,
    ).toBe(200);
  });

  it("formats whole columns from a row down, and new rows inherit it", async () => {
    const api = seeded();
    await update(api, {
      repeatCell: {
        range: {
          sheetId: api.sheetId(TITLE),
          startRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: 2,
        },
        cell: { userEnteredFormat: { numberFormat: TEXT } },
        fields: "userEnteredFormat.numberFormat",
      },
    });
    const formatOf = (r: number, c: number) =>
      api.cells(TITLE)[r]?.[c]?.userEnteredFormat;
    expect(formatOf(0, 0)).toBeUndefined();
    expect(formatOf(3, 1)).toEqual({ numberFormat: TEXT });
    expect(formatOf(1, 2)).toBeUndefined();
    await update(api, rows(api, "insertDimension", 4, 5, true));
    api.setCell(TITLE, 4, 0, { value: "d" });
    expect(formatOf(4, 0)).toEqual({ numberFormat: TEXT });
  });

  it("keeps number formats given to spreadsheets.create", async () => {
    const api = seeded();
    const r = await call(api, "spreadsheets", {
      sheets: [
        {
          properties: { title: TITLE },
          data: [
            {
              startRow: 0,
              startColumn: 0,
              rowData: [
                {
                  values: [
                    {
                      userEnteredValue: { stringValue: "=1" },
                      userEnteredFormat: { numberFormat: TEXT },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    const id = (r.body as { spreadsheetId: string }).spreadsheetId;
    expect(api.cells(TITLE, id)).toEqual([
      [
        {
          userEnteredValue: { stringValue: "=1" },
          userEnteredFormat: { numberFormat: TEXT },
        },
      ],
    ]);
  });
});
