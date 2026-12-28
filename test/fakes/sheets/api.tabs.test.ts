import { describe, expect, it } from "vitest";
import { createFakeSheetsApi, type FakeSheetsApi } from "./api";

const ROOT = "https://sheets.googleapis.com/v4/spreadsheets";
const TEXT = { type: "TEXT" };
const FIELDS = "userEnteredValue,userEnteredFormat.numberFormat";

const call = (api: FakeSheetsApi, path: string, body?: unknown) =>
  api.fetch(`${ROOT}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: "Bearer tok" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const batch = (api: FakeSheetsApi, ...requests: object[]) =>
  call(api, `/${api.spreadsheetId}:batchUpdate`, { requests });

const read = async (
  api: FakeSheetsApi,
  title: string,
  render = "UNFORMATTED_VALUE",
) => {
  const range = encodeURIComponent(`'${title}'`);
  const res = await call(
    api,
    `/${api.spreadsheetId}/values/${range}?valueRenderOption=${render}`,
  );
  return ((await res.json()) as { values?: unknown[][] }).values;
};

const meta = async (api: FakeSheetsApi) => {
  const res = await call(
    api,
    `/${api.spreadsheetId}?fields=sheets.properties(sheetId,title,gridProperties)`,
  );
  const body = (await res.json()) as {
    sheets: Array<{ properties: { sheetId: number; title: string } }>;
  };
  return body.sheets.map((s) => s.properties);
};

const textCell = (value: string) => ({
  ...(value === "" ? {} : { userEnteredValue: { stringValue: value } }),
  userEnteredFormat: { numberFormat: TEXT },
});

const fixture = (rowCount?: number) =>
  createFakeSheetsApi(
    { main: [["Company"]], statuses: [["Status"]] },
    {
      extraTabs: [
        {
          title: "My details",
          values: [
            ["Name", "Value"],
            ["Email", "a@b.c"],
            ["Phone", "123"],
          ],
          ...(rowCount === undefined ? {} : { rowCount }),
          columnCount: 4,
        },
      ],
    },
  );

const sheetId = (api: FakeSheetsApi) => api.sheetId("My details");

const write = (
  api: FakeSheetsApi,
  rowIndex: number,
  cells: object[],
  fields = FIELDS,
) =>
  batch(api, {
    updateCells: {
      start: { sheetId: sheetId(api), rowIndex, columnIndex: 1 },
      rows: [{ values: cells }],
      fields,
    },
  });

const rowsOf = (api: FakeSheetsApi, startIndex: number, endIndex: number) => ({
  sheetId: sheetId(api),
  dimension: "ROWS",
  startIndex,
  endIndex,
});

describe("fake Sheets API: extra tabs", () => {
  it("serves an extra tab's values and reports it in the metadata", async () => {
    const api = fixture();
    expect(await read(api, "My details")).toEqual([
      ["Name", "Value"],
      ["Email", "a@b.c"],
      ["Phone", "123"],
    ]);
    const res = await call(
      api,
      `/${api.spreadsheetId}/values:batchGet?ranges=${encodeURIComponent("'My details'")}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`,
    );
    const body = (await res.json()) as { valueRanges: Array<{ values: [] }> };
    expect(body.valueRanges[0]?.values).toHaveLength(3);
    const tabs = await meta(api);
    expect(tabs.map((t) => t.title)).toEqual([
      "Tracker",
      "Statuses",
      "My details",
    ]);
    expect(new Set(tabs.map((t) => t.sheetId)).size).toBe(3);
  });

  it("tab() returns undefined for a missing tab and the grid size for a seeded one", () => {
    const api = fixture(7);
    expect(api.tab("Nope")).toBeUndefined();
    expect(api.tab("My details")).toMatchObject({
      rowCount: 7,
      columnCount: 4,
      values: [
        ["Name", "Value"],
        ["Email", "a@b.c"],
        ["Phone", "123"],
      ],
    });
  });

  it("deleteDimension removes one row of an extra tab and shifts values, formats and shown texts up", async () => {
    const api = fixture(5);
    await write(api, 2, [textCell("555")]);
    api.setShownAt("My details", 2, 1, "five");
    api.setFill("My details", 2, 0, "#FF0000");
    const res = await batch(api, {
      deleteDimension: { range: rowsOf(api, 1, 2) },
    });
    expect(res.status).toBe(200);
    const tab = api.tab("My details");
    expect(tab?.values).toEqual([
      ["Name", "Value"],
      ["Phone", "555"],
    ]);
    expect(tab?.formats[1]?.[1]).toEqual(TEXT);
    expect(tab?.rowCount).toBe(4);
    expect(api.fills("My details", 0)).toEqual(["#FF0000"]);
    expect(await read(api, "My details", "FORMATTED_VALUE")).toEqual([
      ["Name", "Value"],
      ["Phone", "five"],
    ]);
  });

  it.each([
    ["past the grid", 2, 6],
    ["empty", 2, 2],
    ["before the first row", -1, 1],
    ["of every unfrozen row", 0, 5],
  ])("deleteDimension %s answers 400", async (_, start, end) => {
    const api = fixture(5);
    const res = await batch(api, {
      deleteDimension: { range: rowsOf(api, start, end) },
    });
    expect(res.status).toBe(400);
    expect(api.tab("My details")?.rowCount).toBe(5);
    expect(api.tab("My details")?.values).toHaveLength(3);
  });

  it("deleteDimension of COLUMNS is unsupported", async () => {
    const api = fixture();
    await expect(
      batch(api, {
        deleteDimension: {
          range: { ...rowsOf(api, 0, 1), dimension: "COLUMNS" },
        },
      }),
    ).rejects.toThrow("unsupported deleteDimension COLUMNS");
  });

  it("updateCells stores a string with the TEXT number format on an extra tab", async () => {
    const api = fixture();
    await write(api, 1, [textCell("+380")]);
    expect(api.tab("My details")?.values[1]).toEqual(["Email", "+380"]);
    expect(api.tab("My details")?.formats[1]?.[1]).toEqual(TEXT);
  });

  it("updateCells without userEnteredValue clears the value and keeps the format", async () => {
    const api = fixture();
    await write(api, 1, [textCell("x")]);
    await write(api, 1, [textCell("")]);
    expect(api.tab("My details")?.values[1]).toEqual(["Email", null]);
    expect(api.tab("My details")?.formats[1]?.[1]).toEqual(TEXT);
    await write(api, 2, [textCell("y")]);
    await write(api, 2, [{}], "userEnteredValue");
    expect(api.tab("My details")?.values[2]).toEqual(["Phone", null]);
    expect(api.tab("My details")?.formats[2]?.[1]).toEqual(TEXT);
  });

  it("updateCells of a value drops the cell's earlier shown text", async () => {
    const api = fixture();
    api.setShownAt("My details", 1, 1, "old");
    await write(api, 1, [textCell("new")]);
    expect((await read(api, "My details", "FORMATTED_VALUE"))?.[1]?.[1]).toBe(
      "new",
    );
  });

  it("updateCells outside an extra tab's grid answers 400 and changes nothing", async () => {
    const api = fixture(3);
    const before = api.tab("My details");
    const res = await batch(
      api,
      {
        updateCells: {
          start: { sheetId: sheetId(api), rowIndex: 1, columnIndex: 1 },
          rows: [{ values: [textCell("changed")] }],
          fields: FIELDS,
        },
      },
      {
        updateCells: {
          start: { sheetId: sheetId(api), rowIndex: 3, columnIndex: 0 },
          rows: [{ values: [textCell("late")] }],
          fields: FIELDS,
        },
      },
    );
    expect(res.status).toBe(400);
    expect(api.tab("My details")).toEqual(before);
  });

  it("insertDimension on an extra tab shifts rows down and grows the grid", async () => {
    const api = fixture(3);
    await write(api, 1, [textCell("a@b.c")]);
    api.setShownAt("My details", 2, 1, "shown phone");
    api.setFill("My details", 1, 0, "#FF0000");
    const res = await batch(api, {
      insertDimension: {
        range: rowsOf(api, 2, 3),
        inheritFromBefore: true,
      },
    });
    expect(res.status).toBe(200);
    const tab = api.tab("My details");
    expect(tab?.rowCount).toBe(4);
    expect(tab?.values).toEqual([
      ["Name", "Value"],
      ["Email", "a@b.c"],
      [],
      ["Phone", "123"],
    ]);
    expect(tab?.formats[2]?.[1]).toEqual(TEXT);
    expect(api.fills("My details", 0)).toEqual(["#FF0000", "#FF0000", null]);
    expect(await read(api, "My details", "FORMATTED_VALUE")).toEqual([
      ["Name", "Value"],
      ["Email", "a@b.c"],
      [],
      ["Phone", "shown phone"],
    ]);
  });

  it("insertDimension cannot inherit from before the first row", async () => {
    const api = fixture();
    const res = await batch(api, {
      insertDimension: { range: rowsOf(api, 0, 1), inheritFromBefore: true },
    });
    expect(res.status).toBe(400);
  });

  it("appendDimension grows an extra tab so that a write below fits", async () => {
    const api = fixture(3);
    await batch(api, {
      appendDimension: {
        sheetId: sheetId(api),
        dimension: "ROWS",
        length: 1,
      },
    });
    expect((await write(api, 3, [textCell("z")])).status).toBe(200);
    expect(api.tab("My details")?.rowCount).toBe(4);
  });

  it("a FORMATTED_VALUE read of an extra tab uses setShownAt, else the value as text", async () => {
    const api = createFakeSheetsApi(
      { main: [["Company"]] },
      { extraTabs: [{ title: "My details", values: [[45000, true, 7]] }] },
    );
    api.setShownAt("My details", 0, 0, "15/03/2023");
    expect(await read(api, "My details", "FORMATTED_VALUE")).toEqual([
      ["15/03/2023", "TRUE", "7"],
    ]);
    expect(await read(api, "My details")).toEqual([[45000, true, 7]]);
  });

  it("addTab adds a tab the next metadata read lists, with a fresh sheet id", async () => {
    const api = fixture();
    const before = await meta(api);
    const calls = api.calls.length;
    api.addTab("Mine", [["x"]]);
    expect(api.calls).toHaveLength(calls);
    const after = await meta(api);
    expect(after.map((t) => t.title).at(-1)).toBe("Mine");
    expect(before.map((t) => t.sheetId)).not.toContain(after.at(-1)?.sheetId);
    expect(await read(api, "Mine")).toEqual([["x"]]);
    expect(() => api.addTab("mine")).toThrow("already has a sheet");
  });

  it("create stores a fifth sheet with its number formats and frozen header", async () => {
    const api = fixture();
    const plain = ["Tracker", "Statuses", "Categories", "Settings"].map(
      (title) => ({ properties: { title } }),
    );
    const res = await call(api, "", {
      properties: { title: "New" },
      sheets: [
        ...plain,
        {
          properties: {
            title: "My details",
            gridProperties: { frozenRowCount: 1 },
          },
          data: [
            {
              startRow: 0,
              startColumn: 0,
              rowData: [
                { values: [textCell("Name"), textCell("Value")] },
                { values: [textCell("Email"), textCell("")] },
              ],
            },
          ],
        },
      ],
    });
    const { spreadsheetId } = (await res.json()) as { spreadsheetId: string };
    expect(api.sheetTitles(spreadsheetId)).toHaveLength(5);
    const tab = api.tab("My details", spreadsheetId);
    expect(tab?.values).toEqual([
      ["Name", "Value"],
      ["Email", null],
    ]);
    expect(tab?.formats).toEqual([
      [TEXT, TEXT],
      [TEXT, TEXT],
    ]);
    expect(api.headerStyle("My details", spreadsheetId).frozenRows).toBe(1);
  });

  it("the metadata reports the frozen rows of a tab, only when asked and not 0", async () => {
    const api = fixture();
    const grids = async (fields: string) => {
      const res = await call(
        api,
        `/${api.spreadsheetId}?fields=sheets(properties(sheetId,title,gridProperties(${fields})))`,
      );
      const { sheets } = (await res.json()) as {
        sheets: Array<{ properties: { gridProperties: object } }>;
      };
      return sheets.map((s) => s.properties.gridProperties);
    };
    await batch(api, {
      updateSheetProperties: {
        properties: {
          sheetId: api.sheetId("My details"),
          gridProperties: { frozenRowCount: 1 },
        },
        fields: "gridProperties.frozenRowCount",
      },
    });
    const all = await grids("rowCount,columnCount,frozenRowCount");
    expect(all.at(-1)).toEqual({
      rowCount: 1000,
      columnCount: 4,
      frozenRowCount: 1,
    });
    expect(all[0]).not.toHaveProperty("frozenRowCount");
    const some = await grids("rowCount,columnCount");
    expect(some.at(-1)).toEqual({ rowCount: 1000, columnCount: 4 });
  });

  it("a batch with addSheet and a failing request leaves no tab behind", async () => {
    const api = fixture();
    const res = await batch(
      api,
      { addSheet: { properties: { title: "Extra", sheetId: 77 } } },
      { deleteDimension: { range: rowsOf(api, 0, 5000) } },
    );
    expect(res.status).toBe(400);
    expect(api.tab("Extra")).toBeUndefined();
  });
});
