import { describe, expect, it } from "vitest";
import type { Cell } from "@/tracker/parse";
import { createFakeSheetsApi, type FakeSheetsApi } from "./api";
import { ROW_FIELDS, type Json } from "./model";

const TITLE = "My details";
const H = ["Name", "Value"];
const DETAILS = 1005;
const base = "https://sheets.googleapis.com/v4/spreadsheets/";

function make(details?: Cell[][]): FakeSheetsApi {
  return createFakeSheetsApi({
    main: [["Company", "Title"]],
    ...(details ? { details } : {}),
  });
}
const auth = { Authorization: "Bearer tok" };
const rows = (start: number, end: number) => ({
  sheetId: DETAILS,
  dimension: "ROWS",
  startIndex: start,
  endIndex: end,
});

async function update(
  api: FakeSheetsApi,
  ...requests: object[]
): Promise<{ status: number; message?: string }> {
  const res = await api.fetch(`${base}${api.spreadsheetId}:batchUpdate`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ requests }),
  });
  const body = (await res.json()) as { error?: { message: string } };
  return {
    status: res.status,
    ...(body.error ? { message: body.error.message } : {}),
  };
}

async function get(
  api: FakeSheetsApi,
  path: string,
  query: Record<string, string>,
): Promise<{ status: number; body: Json }> {
  const res = await api.fetch(
    `${base}${api.spreadsheetId}${path}?${new URLSearchParams(query)}`,
    { headers: auth },
  );
  return { status: res.status, body: (await res.json()) as Json };
}

const readRow = async (api: FakeSheetsApi, n: number): Promise<Json[]> => {
  const { body } = await get(api, "", {
    ranges: `'${TITLE}'!${n}:${n}`,
    fields: `sheets(data(rowData(values(${ROW_FIELDS}))))`,
  });
  const [sheet] = body.sheets as Array<{
    data: Array<{ rowData?: Array<{ values: Json[] }> }>;
  }>;
  return sheet?.data[0]?.rowData?.[0]?.values ?? [];
};

/** A, B with a formula, a fill, a note, a shown text and a number format in its own column, C. */
function decorated(): FakeSheetsApi {
  const api = make([H, ["A", "1"], ["B", "2", 4], ["C", "3"]]);
  const tab = api.tab(TITLE);
  tab.setFormula(2, 2, "=2+2");
  tab.setShown(2, 2, "4.00");
  tab.setNote(2, 2, "mine");
  tab.setNumberFormat(2, 2, { type: "NUMBER" });
  api.setFill(TITLE, 2, 2, "#FF0000");
  return api;
}
const extras = (api: FakeSheetsApi, row: number) => {
  const tab = api.tab(TITLE);
  return [
    tab.formula(row, 2),
    tab.note(row, 2),
    tab.numberFormat(row, 2),
    tab.fill(row, 2),
  ];
};
const EXTRAS = ["=2+2", "mine", { type: "NUMBER" }, "#FF0000"];

describe("the details tab", () => {
  it("is seeded, listed by tables() and absent when not seeded", () => {
    expect(make([H]).tables().details).toEqual([H]);
    expect(make().tables()).not.toHaveProperty("details");
  });
});

describe("deleteDimension", () => {
  it("deletes rows; what is below moves up with its formats, notes and formulas", async () => {
    const api = decorated();
    const before = api.tab(TITLE).rowCount();
    expect(
      await update(api, { deleteDimension: { range: rows(1, 2) } }),
    ).toEqual({ status: 200 });
    expect(api.tables().details).toEqual([H, ["B", "2", 4], ["C", "3"]]);
    expect(extras(api, 1)).toEqual(EXTRAS);
    expect(extras(api, 2)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(api.tab(TITLE).rowCount()).toBe(before - 1);
  });

  it("answers 400 when no row that is not frozen would remain", async () => {
    const api = make([H, ["A", "1"]]);
    api.tab(TITLE).setGrid(2, 2);
    api.tab(TITLE).setFrozenRows(1);
    expect(
      (await update(api, { deleteDimension: { range: rows(1, 2) } })).status,
    ).toBe(400);
    expect(api.tables().details).toEqual([H, ["A", "1"]]);
    expect(
      await update(
        api,
        {
          appendDimension: { sheetId: DETAILS, dimension: "ROWS", length: 1 },
        },
        { deleteDimension: { range: rows(1, 2) } },
      ),
    ).toEqual({ status: 200 });
    expect(api.tables().details).toEqual([H]);
  });

  it("answers 400 past the grid", async () => {
    expect(
      (
        await update(make([H]), {
          deleteDimension: { range: rows(1000, 1001) },
        })
      ).status,
    ).toBe(400);
  });

  it("refuses columns", async () => {
    await expect(
      update(make([H]), {
        deleteDimension: { range: { ...rows(1, 2), dimension: "COLUMNS" } },
      }),
    ).rejects.toThrow("unsupported");
  });
});

describe("insertDimension", () => {
  it("moves the rows below with everything they have", async () => {
    const api = decorated();
    await update(api, {
      insertDimension: { range: rows(1, 2), inheritFromBefore: false },
    });
    expect(api.tables().details).toEqual([
      H,
      [],
      ["A", "1"],
      ["B", "2", 4],
      ["C", "3"],
    ]);
    expect(extras(api, 3)).toEqual(EXTRAS);
  });

  it("the new row takes the formats of the row before, not its note or formula", async () => {
    const api = decorated();
    await update(api, {
      insertDimension: { range: rows(3, 4), inheritFromBefore: true },
    });
    expect(extras(api, 3)).toEqual([
      undefined,
      undefined,
      { type: "NUMBER" },
      "#FF0000",
    ]);
  });

  it.each([
    [0, true, 400],
    [1000, true, 200],
    [1000, false, 400],
    [1001, true, 400],
  ])("at row %i, inheritFromBefore %s: %i", async (at, before, status) => {
    const res = await update(make([H]), {
      insertDimension: { range: rows(at, at + 1), inheritFromBefore: before },
    });
    expect(res.status).toBe(status);
  });
});

describe("a whole row", () => {
  it("is read with its values, formulas, formats and notes, and written back", async () => {
    const api = decorated();
    const cells = await readRow(api, 3);
    expect(cells).toEqual([
      { userEnteredValue: { stringValue: "B" } },
      { userEnteredValue: { stringValue: "2" } },
      {
        userEnteredValue: { formulaValue: "=2+2" },
        userEnteredFormat: {
          numberFormat: { type: "NUMBER" },
          backgroundColor: { red: 1 },
        },
        note: "mine",
      },
    ]);
    await update(api, { deleteDimension: { range: rows(2, 3) } });
    expect(
      await update(
        api,
        { insertDimension: { range: rows(2, 3), inheritFromBefore: true } },
        {
          updateCells: {
            start: { sheetId: DETAILS, rowIndex: 2, columnIndex: 0 },
            rows: [{ values: cells }],
            fields: ROW_FIELDS,
          },
        },
      ),
    ).toEqual({ status: 200 });
    expect(api.tables().details?.[2]).toEqual(["B", "2", 4]);
    expect(extras(api, 2)).toEqual(EXTRAS);
  });

  it("a field left out of a written cell clears it", async () => {
    const api = decorated();
    await update(api, {
      updateCells: {
        start: { sheetId: DETAILS, rowIndex: 2, columnIndex: 2 },
        rows: [{ values: [{}] }],
        fields: ROW_FIELDS,
      },
    });
    expect(api.tables().details?.[2]).toEqual(["B", "2", null]);
    expect(extras(api, 2)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("without anything has no cells, and past the grid answers 400", async () => {
    const api = make([H]);
    expect(await readRow(api, 9)).toEqual([]);
    const { status } = await get(api, "", {
      ranges: `'${TITLE}'!1001:1001`,
      fields: `sheets(data(rowData(values(${ROW_FIELDS}))))`,
    });
    expect(status).toBe(400);
  });
});

describe("updateCells of a value", () => {
  it("parses nothing in a stringValue and replaces a formula", async () => {
    const api = decorated();
    await update(api, {
      updateCells: {
        start: { sheetId: DETAILS, rowIndex: 2, columnIndex: 2 },
        rows: [{ values: [{ userEnteredValue: { stringValue: "=1+1" } }] }],
        fields: "userEnteredValue",
      },
    });
    expect(api.tables().details?.[2]?.[2]).toBe("=1+1");
    expect(api.tab(TITLE).formula(2, 2)).toBeUndefined();
    expect(api.tab(TITLE).note(2, 2)).toBe("mine");
  });
});

describe("appendCells", () => {
  /** An appendCells request; each row is given as the strings and numbers to write. */
  const append = (
    rows: Array<Array<string | number>>,
    sheetId: number = DETAILS,
    fields = "userEnteredValue",
  ) => ({
    appendCells: {
      sheetId,
      rows: rows.map((values) => ({
        values: values.map((v) => ({
          userEnteredValue:
            typeof v === "string" ? { stringValue: v } : { numberValue: v },
        })),
      })),
      fields,
    },
  });

  it("lands a row directly below the last row that has a value", async () => {
    const api = make([H, ["A", "1"], ["B", "2"]]);
    expect(
      await update(
        api,
        append([
          ["C", 3],
          ["D", 4],
        ]),
      ),
    ).toEqual({
      status: 200,
    });
    expect(api.tables().details).toEqual([
      H,
      ["A", "1"],
      ["B", "2"],
      ["C", 3],
      ["D", 4],
    ]);
  });

  it("starts at row 0 on a tab without any value", async () => {
    const api = make([]);
    expect(await update(api, append([["A"]]))).toEqual({ status: 200 });
    expect(api.tables().details).toEqual([["A"]]);
  });

  it("a blank row at the end does not count, also one emptied just before", async () => {
    const api = make([H]);
    await update(api, append([["A"], ["B"]]));
    expect(api.tables().details).toEqual([H, ["A"], ["B"]]);
    await update(api, {
      updateCells: {
        start: { sheetId: DETAILS, rowIndex: 2, columnIndex: 0 },
        rows: [{ values: [{}, {}] }],
        fields: ROW_FIELDS,
      },
    });
    expect(api.tables().details?.[2]).toEqual([null, null]);
    await update(api, append([["C"]]));
    expect(api.tables().details).toEqual([H, ["A"], ["C", null]]);
  });

  it("a row of empty strings does not count, and a grid with room keeps its size", async () => {
    const api = make([H, ["", ""]]);
    api.tab(TITLE).setGrid(10, 26);
    await update(api, append([["A"]]));
    expect(api.tables().details?.[1]?.[0]).toBe("A");
    expect(api.tab(TITLE).rowCount()).toBe(10);
  });

  it("a later request that fails takes the appended row and the grown grid back", async () => {
    const api = make([H]);
    api.tab(TITLE).setGrid(1, 26);
    const res = await update(api, append([["A"]]), append([["B"]], 999));
    expect(res.status).toBe(400);
    expect(api.tables().details).toEqual([H]);
    expect(api.tab(TITLE).rowCount()).toBe(1);
  });

  it("grows a full grid instead of failing", async () => {
    const api = make([H, ["A", "1"]]);
    api.tab(TITLE).setGrid(2, 26);
    expect(await update(api, append([["B"]]))).toEqual({ status: 200 });
    expect(api.tab(TITLE).rowCount()).toBe(3);
    expect(api.tables().details?.[2]).toEqual(["B"]);
  });

  it("answers 400 when a row has more values than columns", async () => {
    const api = make([H]);
    api.tab(TITLE).setGrid(1000, 2);
    const res = await update(api, append([["A", "B", "C"]]));
    expect(res.status).toBe(400);
    expect(res.message).toBe("Range (My details!C2) exceeds grid limits.");
    expect(api.tables().details).toEqual([H]);
  });

  it("answers 400 for an unknown sheetId", async () => {
    const res = await update(make([H]), append([["A"]], 999));
    expect(res.status).toBe(400);
    expect(res.message).toBe("No grid with id: 999");
  });

  it("refuses fields other than userEnteredValue", async () => {
    await expect(
      update(make([H]), append([["A"]], DETAILS, "userEnteredFormat")),
    ).rejects.toThrow("unsupported");
  });

  it("stores a stringValue as text and drops the formula and shown text of the cell", async () => {
    const api = make([H]);
    const tab = api.tab(TITLE);
    tab.setFormula(1, 0, "=2+2");
    tab.setShown(1, 0, "4");
    expect(await update(api, append([["=1+1"]]))).toEqual({ status: 200 });
    expect(api.tables().details?.[1]).toEqual(["=1+1"]);
    expect(tab.formula(1, 0)).toBeUndefined();
    const { body } = await get(
      api,
      `/values/${encodeURIComponent(`'${TITLE}'`)}`,
      { valueRenderOption: "FORMATTED_VALUE" },
    );
    expect(body.values).toEqual([H, ["=1+1"]]);
  });

  it("two appends in one batchUpdate land on two rows, in order", async () => {
    const api = make([H]);
    expect(await update(api, append([["A"]]), append([["B"]]))).toEqual({
      status: 200,
    });
    expect(api.tables().details).toEqual([H, ["A"], ["B"]]);
  });
});

describe("repeatCell of a number format", () => {
  it("covers the columns from the start row down", async () => {
    const api = make([H, ["A", "1"]]);
    const format = { type: "TEXT" };
    await update(api, {
      repeatCell: {
        range: {
          sheetId: DETAILS,
          startRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: 2,
        },
        cell: { userEnteredFormat: { numberFormat: format } },
        fields: "userEnteredFormat.numberFormat",
      },
    });
    const tab = api.tab(TITLE);
    expect(tab.numberFormat(0, 0)).toBeUndefined();
    expect(tab.numberFormat(1, 0)).toEqual(format);
    expect(tab.numberFormat(999, 1)).toEqual(format);
    expect(tab.numberFormat(1, 2)).toBeUndefined();
  });
});

describe("reads", () => {
  it("FORMATTED_VALUE of any tab gives what the sheet shows", async () => {
    const api = make([H, ["Born", 36526]]);
    api.tab(TITLE).setShown(1, 1, "2000-01-01");
    const { body } = await get(
      api,
      `/values/${encodeURIComponent(`'${TITLE}'`)}`,
      { valueRenderOption: "FORMATTED_VALUE" },
    );
    expect(body.values).toEqual([H, ["Born", "2000-01-01"]]);
  });

  it("the metadata tells the frozen rows when asked, and leaves out none", async () => {
    const api = make([H]);
    const grid = async () => {
      const { body } = await get(api, "", {
        fields:
          "sheets(properties(sheetId,title,gridProperties(rowCount,columnCount,frozenRowCount)))",
      });
      return (
        body.sheets as Array<{ properties: { gridProperties: Json } }>
      ).at(-1)?.properties.gridProperties;
    };
    expect(await grid()).toEqual({ rowCount: 1000, columnCount: 26 });
    api.tab(TITLE).setFrozenRows(1);
    expect(await grid()).toMatchObject({ frozenRowCount: 1 });
  });
});

describe("edits by hand", () => {
  it("adds, renames and refills a tab", () => {
    const api = make();
    api.addSheet("Mine", [H]);
    api.tab("Mine").rename(TITLE);
    api.tab(TITLE).setValues([H, ["A", "1"]]);
    expect(api.tables().details).toEqual([H, ["A", "1"]]);
  });
});
