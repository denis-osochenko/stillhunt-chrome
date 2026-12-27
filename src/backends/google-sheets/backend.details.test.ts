import { afterEach, describe, expect, it, vi } from "vitest";
import type { FakeSheetsApi } from "@@/test/fakes/sheets/api";
import { clientFor, seedTables, setup } from "@@/test/helpers/sheets-backend";
import { SheetsBackend } from "./backend";
import { must } from "@@/test/helpers/must";
import { detailsTable, type DetailChange } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";

afterEach(() => {
  vi.restoreAllMocks();
});

const TITLE = "My details";

const tab = (): Cell[][] => [
  ["Name", "Value"],
  ["Email", "alex@example.com"],
  ["Phone", "+48 555 010 199"],
];

const withTab = (details: Cell[][] = tab()) =>
  setup({ ...seedTables(), details });

const metadataReads = (api: FakeSheetsApi) =>
  api.calls.filter(
    (c) =>
      c.method === "GET" &&
      /^spreadsheets\/[^/]+$/.test(c.path) &&
      c.query.ranges === undefined,
  ).length;
const formattedReads = (api: FakeSheetsApi) =>
  api.calls.filter((c) => c.query.valueRenderOption?.[0] === "FORMATTED_VALUE");
const writes = (api: FakeSheetsApi) =>
  api.calls.filter((c) => c.method !== "GET");

describe("Google Sheets: reading My details", () => {
  it("reads the tab with the other ranges and asks for nothing more", async () => {
    const { api, backend } = withTab();
    await backend.load();
    const first = api.calls.length;
    const metadata = metadataReads(api);
    const result = await backend.load();
    expect(result.details).toEqual([
      { name: "Email", value: "alex@example.com" },
      { name: "Phone", value: "+48 555 010 199" },
    ]);
    expect(metadataReads(api)).toBe(metadata);
    const batchGet = api.calls
      .slice(first)
      .find((c) => c.path.endsWith("values:batchGet"));
    expect(batchGet?.query.ranges).toContain(`'${TITLE}'`);
    expect(formattedReads(api)).toEqual([]);
  });

  it("asks for the tab list once more while there is no tab", async () => {
    const { api, backend } = setup();
    await backend.load();
    expect(metadataReads(api)).toBe(1);
    await backend.load();
    expect(metadataReads(api)).toBe(2);
    await backend.load();
    expect(metadataReads(api)).toBe(3);
  });

  it("sees a tab made by hand on the next load, whatever its case", async () => {
    const { api, backend } = setup();
    expect((await backend.load()).details).toBeNull();
    api.addSheet(" my DETAILS ", tab());
    expect((await backend.load()).details).toHaveLength(2);
  });

  it("never takes the main tab for it", async () => {
    const { backend } = setup(
      { main: [["Company", "Title"]] },
      { mainTitle: TITLE },
    );
    expect((await backend.load()).details).toBeNull();
  });

  it("reads a number, a date and a boolean as the sheet shows them", async () => {
    const { api, backend } = withTab([
      ["Name", "Value"],
      ["Phone", 48555],
      ["Born", 36526],
      [2026, true],
    ]);
    api.setCell(TITLE, 2, 1, { shown: "1 January 2000" });
    expect((await backend.load()).details).toEqual([
      { name: "Phone", value: "48555" },
      { name: "Born", value: "1 January 2000" },
      { name: "2026", value: "TRUE" },
    ]);
    expect(formattedReads(api)).toHaveLength(1);
  });

  it("asks for the shown text for no number in another column", async () => {
    const { api, backend } = withTab([
      ["Name", "Value", "Extra"],
      ["Phone", "1", 7],
    ]);
    await backend.load();
    expect(formattedReads(api)).toEqual([]);
  });

  it("shows the raw text when the shown text cannot be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { api, backend } = withTab([
      ["Name", "Value"],
      ["Phone", 48555],
    ]);
    api.failOn(`values/${encodeURIComponent(`'${TITLE}'`)}`, 400);
    expect((await backend.load()).details).toEqual([
      { name: "Phone", value: "48555" },
    ]);
    expect(console.warn).toHaveBeenCalled();
  });

  it("load, ensureSchema and ensureFormatting write nothing to the tab", async () => {
    const { api, backend } = setup({ ...seedTables(), details: tab() }, {}, {});
    await backend.load();
    await backend.ensureSchema();
    await backend.ensureFormatting();
    const id = api.sheetId(TITLE);
    expect(JSON.stringify(writes(api).map((c) => c.body))).not.toContain(
      `"sheetId":${id}`,
    );
    expect(api.tables().details).toEqual(tab());
  });

  it("and add no tab to a tracker without one", async () => {
    const { api, backend } = setup(seedTables(), {}, {});
    await backend.load();
    await backend.ensureSchema();
    await backend.ensureFormatting();
    expect(api.sheetTitles()).not.toContain(TITLE);
    expect(JSON.stringify(writes(api).map((c) => c.body))).not.toContain(TITLE);
  });
});

const TEXT = { type: "TEXT", pattern: "@" };
const ROW_FIELDS =
  "userEnteredValue,userEnteredFormat,note,textFormatRuns,dataValidation";
const BOTH = "userEnteredValue,userEnteredFormat.numberFormat";

const textCell = (value: string) => ({
  ...(value === "" ? {} : { userEnteredValue: { stringValue: value } }),
  userEnteredFormat: { numberFormat: TEXT },
});
const set = (
  name: string,
  field: "name" | "value",
  text: string,
): DetailChange => ({ kind: "set", name, field, text });
const add = (name: string, value = ""): DetailChange => ({
  kind: "add",
  name,
  value,
});
const remove = (name: string): DetailChange => ({
  kind: "remove",
  name,
  undoId: "u",
});

/** The request lists of the batchUpdates sent after `from`. */
const batches = (api: FakeSheetsApi, from = 0): object[][] =>
  api.calls
    .slice(from)
    .filter((c) => c.path.endsWith(":batchUpdate"))
    .map((c) => (c.body as { requests: object[] }).requests);

const oneCell = (
  sheetId: number,
  rowIndex: number,
  columnIndex: number,
  cell: object,
  fields = BOTH,
) => ({
  updateCells: {
    start: { sheetId, rowIndex, columnIndex },
    rows: [{ values: [cell] }],
    fields,
  },
});

const rowRange = (sheetId: number, row: number) => ({
  sheetId,
  dimension: "ROWS",
  startIndex: row,
  endIndex: row + 1,
});

describe("Google Sheets: changing My details", () => {
  const prepared = async (details: Cell[][] = tab()) => {
    const ctx = withTab(details);
    await ctx.backend.load();
    return { ...ctx, id: ctx.api.sheetId(TITLE), from: ctx.api.calls.length };
  };

  it("writes a changed value as one cell, a text string in a text cell", async () => {
    const { api, backend, id, from } = await prepared();
    await backend.changeDetails(set("Phone", "value", "=1+1"));
    expect(batches(api, from)).toEqual([[oneCell(id, 2, 1, textCell("=1+1"))]]);
    expect(api.cells(TITLE)[2]?.[1]).toEqual(textCell("=1+1"));
  });

  it("clears a value and keeps the cell's format", async () => {
    const { api, backend, id, from } = await prepared();
    await backend.changeDetails(set("Phone", "value", ""));
    expect(batches(api, from)).toEqual([
      [oneCell(id, 2, 1, textCell(""), "userEnteredValue")],
    ]);
    expect(api.tables().details?.[2]).toEqual(["Phone", null]);
  });

  it("sends nothing for an unchanged text", async () => {
    const { api, backend, from } = await prepared();
    await backend.changeDetails(set("Email", "value", "alex@example.com"));
    expect(batches(api, from)).toEqual([]);
  });

  it("adds the two cells of the row after the last one, a blank value included", async () => {
    const { api, backend, id, from } = await prepared();
    await backend.changeDetails(add("Website"));
    expect(batches(api, from)).toEqual([
      [oneCell(id, 3, 0, textCell("Website")), oneCell(id, 3, 1, textCell(""))],
    ]);
  });

  it("grows the grid before adding at its edge", async () => {
    const { api, backend, id, from } = await prepared();
    api.setGrid(TITLE, { rows: 3, columns: 1 });
    await backend.changeDetails(add("Website", "w"));
    expect(must(batches(api, from)[0]).slice(0, 2)).toEqual([
      { appendDimension: { sheetId: id, dimension: "ROWS", length: 1 } },
      { appendDimension: { sheetId: id, dimension: "COLUMNS", length: 1 } },
    ]);
    expect(api.tables().details?.[3]).toEqual(["Website", "w"]);
  });

  it("reads the row, then deletes it", async () => {
    const { api, backend, id, from } = await prepared();
    const removed = await backend.changeDetails(remove("Email"));
    const read = api.calls
      .slice(from)
      .find((c) => c.query.ranges?.[0] === `'${TITLE}'!2:2`);
    expect(read?.query.fields).toEqual([
      `sheets(data(rowData(values(${ROW_FIELDS}))))`,
    ]);
    expect(batches(api, from)).toEqual([
      [{ deleteDimension: { range: rowRange(id, 1) } }],
    ]);
    expect(removed?.cells).toEqual([
      { userEnteredValue: { stringValue: "Email" } },
      { userEnteredValue: { stringValue: "alex@example.com" } },
    ]);
  });

  it("appends a row before deleting the only one below the header", async () => {
    const { api, backend, id, from } = await prepared([
      ["Name", "Value"],
      ["a", "1"],
    ]);
    api.setGrid(TITLE, { rows: 2 });
    await backend.changeDetails(remove("a"));
    expect(batches(api, from)).toEqual([
      [
        { appendDimension: { sheetId: id, dimension: "ROWS", length: 1 } },
        { deleteDimension: { range: rowRange(id, 1) } },
      ],
    ]);
  });

  it("deletes nothing when the row cannot be read", async () => {
    const { api, from } = await prepared();
    const fetch = api.fetch;
    const failing: typeof fetch = async (input, init) =>
      String(input).includes("note")
        ? new Response("{}", { status: 403 })
        : fetch(input, init);
    const other = new SheetsBackend(
      clientFor(failing).client,
      api.spreadsheetId,
      { formatOnLoad: false },
    );
    await expect(other.changeDetails(remove("Email"))).rejects.toMatchObject({
      code: "Forbidden",
    });
    expect(batches(api, from)).toEqual([]);
    expect(api.tables().details).toEqual(tab());
  });

  it("brings back a formula, a note and formats of the user's own column", async () => {
    const { api, backend, id } = await prepared([
      ["Name", "Value", "Mine"],
      ["a", "1", "2"],
      ["b", "3", "4"],
    ]);
    api.setCell(TITLE, 1, 2, {
      formula: "=1+1",
      note: "why",
      format: { textFormat: { italic: true } },
    });
    const before = api.cells(TITLE)[1];
    const removed = must(await backend.changeDetails(remove("a")));
    const from = api.calls.length;
    await backend.changeDetails({ kind: "restore", row: removed });
    expect(api.cells(TITLE)[1]).toEqual(before);
    expect(batches(api, from)).toEqual([
      [
        {
          insertDimension: {
            range: rowRange(id, 1),
            inheritFromBefore: false,
          },
        },
        {
          updateCells: {
            start: { sheetId: id, rowIndex: 1, columnIndex: 0 },
            rows: [{ values: removed.cells }],
            fields: ROW_FIELDS,
          },
        },
      ],
    ]);
  });

  it("inherits from the row above when it is not the header, also at the grid's end", async () => {
    const { api, backend } = await prepared();
    const removed = must(await backend.changeDetails(remove("Phone")));
    api.setGrid(TITLE, { rows: 2 });
    const from = api.calls.length;
    await backend.changeDetails({ kind: "restore", row: removed });
    expect(must(batches(api, from)[0])[0]).toMatchObject({
      insertDimension: { inheritFromBefore: true },
    });
    expect(api.tables().details).toEqual(tab());
  });

  const whole = (rows: string[][], sheetId: number) => ({
    updateCells: {
      start: { sheetId, rowIndex: 0, columnIndex: 0 },
      rows: rows.map(([name = "", value = ""]) => ({
        values: [textCell(name), textCell(value)],
      })),
      fields: BOTH,
    },
  });

  const creation = (sheetId: number) => [
    expect.objectContaining({ repeatCell: expect.anything() as object }),
    {
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
        fields: "gridProperties.frozenRowCount",
      },
    },
    {
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: 2,
        },
        cell: { userEnteredFormat: { numberFormat: TEXT } },
        fields: "userEnteredFormat.numberFormat",
      },
    },
  ];

  const changed = () => {
    const rows = detailsTable().map((r) => r.map(String));
    rows[3] = ["Phone", "007"];
    return rows;
  };

  it("creates a missing tab with the change in one batchUpdate", async () => {
    const { api, backend } = setup();
    await backend.load();
    const from = api.calls.length;
    await backend.changeDetails(set("Phone", "value", "007"));
    const id = api.sheetId(TITLE);
    expect(batches(api, from)).toEqual([
      [
        { addSheet: { properties: { sheetId: id, title: TITLE } } },
        ...creation(id),
        whole(changed(), id),
      ],
    ]);
    expect(api.headerStyle(TITLE).frozenRows).toBe(1);
    expect(api.cells(TITLE)[3]).toEqual([textCell("Phone"), textCell("007")]);
  });

  it("fills a blank tab without adding one", async () => {
    const { api, backend, id, from } = await prepared([["", ""]]);
    await backend.changeDetails(set("Phone", "value", "007"));
    expect(batches(api, from)).toEqual([
      [...creation(id), whole(changed(), id)],
    ]);
  });

  it("keeps the predefined row's cells when the first change is a removal", async () => {
    const { backend } = setup();
    const removed = must(await backend.changeDetails(remove("Email")));
    expect(removed.cells).toEqual([textCell("Email"), textCell("")]);
  });

  it("runs again when the tab appeared before the batch added it", async () => {
    const { api, backend } = setup();
    await backend.load();
    api.failOn(":batchUpdate", 400);
    await backend.changeDetails(add("Portfolio", "p"));
    expect(api.tables().details).toHaveLength(detailsTable().length + 1);
  });

  it("finds a row typed as a number by the text the sheet shows", async () => {
    const { api, backend, id, from } = await prepared([
      ["Name", "Value"],
      [2026, "a"],
    ]);
    await backend.changeDetails(set("2026", "value", "b"));
    expect(batches(api, from)).toEqual([[oneCell(id, 1, 1, textCell("b"))]]);
  });

  it("fails a change when the shown text cannot be read", async () => {
    const { api, backend, from } = await prepared([
      ["Name", "Value"],
      [2026, "a"],
    ]);
    api.failOn(`values/${encodeURIComponent(`'${TITLE}'`)}`, 400);
    await expect(
      backend.changeDetails(set("2026", "value", "b")),
    ).rejects.toThrow();
    expect(batches(api, from)).toEqual([]);
  });

  it("writes no userEnteredValue but a string outside restore", async () => {
    const { api, backend } = setup();
    for (const value of ["=1+1", "007", "2026-12-25", "TRUE"]) {
      await backend.changeDetails(add(value, value));
      await backend.changeDetails(set(value, "value", `${value} `.repeat(2)));
    }
    const sent = JSON.stringify(batches(api));
    expect(sent).toContain("stringValue");
    expect(sent).not.toMatch(/numberValue|boolValue|formulaValue/);
  });
});
