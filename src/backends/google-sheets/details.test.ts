import { afterEach, describe, expect, it, vi } from "vitest";
import type { FakeSheetsApi } from "@@/test/fakes/sheets/api";
import { normTable } from "@@/test/contracts/backend/harness";
import {
  clientFor,
  rejection,
  seedTables,
  setup,
} from "@@/test/helpers/sheets-backend";
import { PREDEFINED_DETAILS, type RemovedDetail } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { createSheetsTracker } from "./backend";

afterEach(() => {
  vi.restoreAllMocks();
});

const TAB = "My details";
const TEXT = { numberFormat: { type: "TEXT" } };
const EMPTY = PREDEFINED_DETAILS.map((name) => ({ name, value: "" }));

const withDetails = (details: Cell[][]) => setup({ ...seedTables(), details });

const PAIRS: Cell[][] = [
  ["Name", "Value"],
  ["Phone", "1"],
  ["GitHub", "2"],
];

/** The requests of every batchUpdate from call `from` on. */
const batches = (api: FakeSheetsApi, from = 0): object[][] =>
  api.calls
    .slice(from)
    .filter((c) => c.path.endsWith(":batchUpdate"))
    .map((c) => (c.body as { requests: object[] }).requests);

const formattedReads = (api: FakeSheetsApi) =>
  api.calls.filter((c) =>
    c.query.valueRenderOption?.includes("FORMATTED_VALUE"),
  );

const rowReads = (api: FakeSheetsApi) =>
  api.calls.filter((c) => c.query.fields?.[0]?.includes("userEnteredValue"));

/** A batchUpdate made behind the backend's back, as the user's edit in the sheet. */
async function edit(api: FakeSheetsApi, ...requests: object[]): Promise<void> {
  await api.fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${api.spreadsheetId}:batchUpdate`,
    {
      method: "POST",
      headers: { Authorization: "Bearer t" },
      body: JSON.stringify({ requests }),
    },
  );
}

/** A cell put back as it was stored. */
const storedCells = (
  sheetId: number,
  rowIndex: number,
  columnIndex: number,
  value: string,
) => ({
  updateCells: {
    start: { sheetId, rowIndex, columnIndex },
    rows: [{ values: [{ userEnteredValue: { stringValue: value } }] }],
    fields: "userEnteredValue,userEnteredFormat,note,dataValidation",
  },
});

const textCells = (
  sheetId: number,
  rowIndex: number,
  columnIndex: number,
  value: string,
) => ({
  updateCells: {
    start: { sheetId, rowIndex, columnIndex },
    rows: [
      {
        values: [
          {
            ...(value ? { userEnteredValue: { stringValue: value } } : {}),
            userEnteredFormat: TEXT,
          },
        ],
      },
    ],
    fields: "userEnteredValue,userEnteredFormat.numberFormat",
  },
});

const removal = async (p: Promise<RemovedDetail | null>) => {
  const removed = await p;
  if (removed === null) throw new Error("a removal returns the row");
  return removed;
};

describe("google-sheets details: reading (my-details HLD §5)", () => {
  it("reads the tab in the load's batchGet and writes nothing", async () => {
    const { api, backend } = withDetails(PAIRS);
    expect((await backend.load()).details).toEqual([
      { name: "Phone", value: "1" },
      { name: "GitHub", value: "2" },
    ]);
    const get = api.calls.find((c) => c.path.endsWith("values:batchGet"));
    expect(get?.query.ranges).toContain("'My details'");
    expect(batches(api)).toEqual([]);
    expect(formattedReads(api)).toEqual([]);
  });

  it("opening and loading a tracker without the tab leaves it without", async () => {
    const { api, backend } = setup(seedTables(), {}, {});
    await backend.ensureSchema();
    expect((await backend.load()).details).toEqual(EMPTY);
    expect(JSON.stringify(batches(api))).not.toContain(TAB);
    expect(api.sheetTitles()).not.toContain(TAB);
  });

  it("finds a tab titled my DETAILS", async () => {
    const { api, backend } = setup();
    await edit(api, { addSheet: { properties: { title: "my DETAILS" } } });
    await backend.changeDetails({ kind: "add", name: "Tel", value: "5" });
    expect((await backend.load()).details).toContainEqual({
      name: "Tel",
      value: "5",
    });
    expect(api.sheetTitles().filter((t) => /details/i.test(t))).toEqual([
      "my DETAILS",
    ]);
  });

  it("finds a tab the user adds while the tab list is cached", async () => {
    const { api, backend } = setup();
    await backend.load();
    await edit(api, { addSheet: { properties: { title: TAB } } });
    const sheetId = api.sheetId(TAB);
    await edit(api, textCells(sheetId, 0, 0, "Name"));
    await edit(api, textCells(sheetId, 0, 1, "Value"));
    await edit(api, textCells(sheetId, 1, 0, "Tel"));
    expect((await backend.load()).details).toEqual([
      { name: "Tel", value: "" },
    ]);
    const before = api.calls.length;
    await backend.changeDetails({ kind: "setValue", name: "Tel", value: "5" });
    expect(batches(api, before)).toEqual([[textCells(sheetId, 1, 1, "5")]]);
  });

  it("numbers and dates typed by hand load as the sheet shows them", async () => {
    const { api, backend } = withDetails([
      ["Name", "Value"],
      ["Phone", 48555010199],
      ["Since", 46082],
      [2026, true],
    ]);
    api.setShownAt(TAB, 2, 1, "2026-03-01");
    expect((await backend.load()).details).toEqual([
      { name: "Phone", value: "48555010199" },
      { name: "Since", value: "2026-03-01" },
      { name: "2026", value: "TRUE" },
    ]);
    expect(formattedReads(api).map((c) => decodeURIComponent(c.path))).toEqual([
      `spreadsheets/${api.spreadsheetId}/values/'My details'`,
    ]);
  });

  it("a number in an extra column or the header causes no request", async () => {
    const { api, backend } = withDetails([
      ["Name", "Value", 7],
      ["Phone", "1", 46082],
    ]);
    await backend.load();
    expect(formattedReads(api)).toEqual([]);
  });

  it("a failed read of the shown text keeps the load working", async () => {
    const { api, backend } = withDetails([
      ["Name", "Value"],
      ["Since", 46082],
    ]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    api.failOn(encodeURIComponent("'My details'"), 403);
    expect((await backend.load()).details).toEqual([
      { name: "Since", value: "46082" },
    ]);
    expect(warn).toHaveBeenCalled();
  });
});

describe("google-sheets details: a new tracker (my-details HLD §4)", () => {
  it("is created with the tab, its names and text-formatted values", async () => {
    const { api } = setup();
    const { client } = clientFor(api.fetch);
    const { spreadsheetId: id } = await createSheetsTracker(client, {
      title: "J",
      statusMode: "single",
    });
    expect(api.sheetTitles(id).at(-1)).toBe(TAB);
    expect(normTable(api.tables(id).details)).toEqual([
      ["Name", "Value"],
      ...PREDEFINED_DETAILS.map((n) => [n]),
    ]);
    for (let r = 1; r <= 6; r++)
      expect(api.cellData(TAB, r, 1, id)).toEqual({ userEnteredFormat: TEXT });
    expect(api.headerStyle(TAB, id)).toMatchObject({
      frozenRows: 1,
      cells: [{ bold: true }, { bold: true }],
    });
  });
});

describe("google-sheets details: the first change (my-details HLD §4)", () => {
  it("adds the tab with a header style and the table in one batchUpdate", async () => {
    const { api, backend } = setup();
    await backend.changeDetails({
      kind: "setValue",
      name: "Email",
      value: "a@b.c",
    });
    expect(batches(api)).toHaveLength(1);
    const kinds = batches(api)[0]?.map((r) => Object.keys(r)[0]);
    expect(kinds?.slice(0, 3)).toEqual([
      "addSheet",
      "repeatCell",
      "updateSheetProperties",
    ]);
    expect(api.headerStyle(TAB).frozenRows).toBe(1);
    expect(api.cellData(TAB, 2, 1)).toEqual({
      userEnteredValue: { stringValue: "a@b.c" },
      userEnteredFormat: TEXT,
    });
    expect((await backend.load()).details[1]).toEqual({
      name: "Email",
      value: "a@b.c",
    });
  });

  it("styles and fills a blank tab without adding one", async () => {
    const { api, backend } = withDetails([]);
    api.resize(TAB, { rowCount: 1, columnCount: 1 });
    await backend.changeDetails({ kind: "add", name: "Tel", value: "5" });
    const kinds = batches(api)[0]?.map((r) => Object.keys(r)[0]);
    expect(kinds).not.toContain("addSheet");
    expect(kinds).toContain("repeatCell");
    expect(api.grid(TAB)).toEqual({
      rowCount: 8,
      columnCount: 2,
      frozenRows: 1,
    });
    expect((await backend.load()).details).toHaveLength(7);
  });
});

describe("google-sheets details: writes (my-details HLD §4)", () => {
  it("a changed value is exactly one cell", async () => {
    const { api, backend } = withDetails(PAIRS);
    await backend.changeDetails({
      kind: "setValue",
      name: "GitHub",
      value: "x",
    });
    await backend.changeDetails({ kind: "setValue", name: "Phone", value: "" });
    const id = api.sheetId(TAB);
    expect(batches(api)).toEqual([
      [textCells(id, 2, 1, "x")],
      [textCells(id, 1, 1, "")],
    ]);
  });

  it("an unchanged value sends no request", async () => {
    const { api, backend } = withDetails(PAIRS);
    await backend.changeDetails({
      kind: "setValue",
      name: "Phone",
      value: "1",
    });
    expect(batches(api)).toEqual([]);
  });

  it.each(["+48555", "0048", "=1+1", "12.50", "2026-01-02"])(
    "%s comes back unchanged as a string",
    async (value) => {
      const { api, backend } = withDetails(PAIRS);
      await backend.changeDetails({ kind: "setValue", name: "Phone", value });
      expect(api.cellData(TAB, 1, 1).userEnteredValue).toEqual({
        stringValue: value,
      });
      expect((await backend.load()).details[0]?.value).toBe(value);
    },
  );

  it("an add goes into the free row below the last one", async () => {
    const { api, backend } = withDetails(PAIRS);
    await backend.changeDetails({ kind: "add", name: "Web", value: "w" });
    const id = api.sheetId(TAB);
    expect(batches(api)).toEqual([
      [textCells(id, 3, 0, "Web"), textCells(id, 3, 1, "w")],
    ]);
    expect(rowReads(api)).toEqual([]);
  });

  it("an add to a full grid appends a row first", async () => {
    const { api, backend } = withDetails(PAIRS);
    api.resize(TAB, { rowCount: 3 });
    await backend.changeDetails({ kind: "add", name: "Web", value: "w" });
    expect(batches(api)[0]?.[0]).toEqual({
      appendDimension: {
        sheetId: api.sheetId(TAB),
        dimension: "ROWS",
        length: 1,
      },
    });
    await backend.changeDetails({ kind: "add", name: "Two", value: "" });
    expect(api.grid(TAB).rowCount).toBe(5);
    expect((await backend.load()).details.map((d) => d.name)).toEqual([
      "Phone",
      "GitHub",
      "Web",
      "Two",
    ]);
  });

  it("a removal deletes exactly that row, after reading its cells once", async () => {
    const { api, backend } = withDetails(PAIRS);
    await backend.changeDetails({ kind: "remove", name: "Phone" });
    expect(batches(api)).toEqual([
      [
        {
          deleteDimension: {
            range: {
              sheetId: api.sheetId(TAB),
              dimension: "ROWS",
              startIndex: 1,
              endIndex: 2,
            },
          },
        },
      ],
    ]);
    expect(rowReads(api)).toHaveLength(1);
  });

  it("the only row below the header is removed after a row is appended", async () => {
    const { api, backend } = withDetails(PAIRS.slice(0, 2));
    api.resize(TAB, { rowCount: 2, columnCount: 2 });
    await backend.changeDetails({
      kind: "setValue",
      name: "Phone",
      value: "3",
    });
    const sheetId = api.sheetId(TAB);
    const before = api.calls.length;
    // A frozen header, as on a tab of ours: Sheets refuses to delete the last other row.
    await edit(api, {
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
        fields: "gridProperties.frozenRowCount",
      },
    });
    await backend.changeDetails({ kind: "remove", name: "Phone" });
    expect(batches(api, before + 1)[0]?.map((r) => Object.keys(r)[0])).toEqual([
      "appendDimension",
      "deleteDimension",
    ]);
    expect(api.grid(TAB).rowCount).toBe(2);
    expect((await backend.load()).details).toEqual([]);
  });

  it("a restore below blank rows writes the row where it was", async () => {
    const { api, backend } = withDetails([
      ["Name", "Value"],
      ["Phone", "1"],
      [],
      [],
      ["GitHub", "2"],
    ]);
    api.resize(TAB, { rowCount: 5 });
    const removed = await removal(
      backend.changeDetails({ kind: "remove", name: "GitHub" }),
    );
    const before = api.calls.length;
    await backend.changeDetails({ kind: "restore", removed });
    expect(batches(api, before)[0]?.map((r) => Object.keys(r)[0])).toEqual([
      "appendDimension",
      "updateCells",
      "updateCells",
    ]);
    expect(api.cellData(TAB, 4, 0).userEnteredValue).toEqual({
      stringValue: "GitHub",
    });
  });

  it("a restore in the middle inserts a row", async () => {
    const { api, backend } = withDetails(PAIRS);
    const removed = await removal(
      backend.changeDetails({ kind: "remove", name: "Phone" }),
    );
    const before = api.calls.length;
    await backend.changeDetails({ kind: "restore", removed });
    const id = api.sheetId(TAB);
    expect(batches(api, before)).toEqual([
      [
        {
          insertDimension: {
            range: {
              sheetId: id,
              dimension: "ROWS",
              startIndex: 1,
              endIndex: 2,
            },
            inheritFromBefore: false,
          },
        },
        storedCells(id, 1, 0, "Phone"),
        storedCells(id, 1, 1, "1"),
      ],
    ]);
  });
});

describe("google-sheets details: the removed row's cells (my-details HLD §4)", () => {
  const table: Cell[][] = [
    ["Name", "Value", "Formula", "Date", "Plain"],
    ["Phone", "1", "(computed)", 46082, "p"],
    ["GitHub", "2"],
  ];
  const DATE = { numberFormat: { type: "DATE", pattern: "yyyy-mm-dd" } };

  function styledTab() {
    const made = withDetails(table);
    const { api } = made;
    api.setFormulaAt(TAB, 1, 2, "=LEN(B2)");
    api.setFormulaAt(TAB, 1, 1, '=1&""');
    api.setNote(TAB, 1, 3, "since");
    api.setNote(TAB, 1, 5, "on an empty cell");
    const sheetId = api.sheetId(TAB);
    return { ...made, sheetId };
  }

  it("formulas, a dated cell and notes are back, also in Value and on an empty cell, after remove and restore", async () => {
    const { api, backend, sheetId } = styledTab();
    await edit(api, {
      updateCells: {
        start: { sheetId, rowIndex: 1, columnIndex: 3 },
        rows: [{ values: [{ userEnteredFormat: DATE }] }],
        fields: "userEnteredFormat.numberFormat",
      },
    });
    const cells = () => [0, 1, 2, 3, 4, 5].map((c) => api.cellData(TAB, 1, c));
    const original = cells();
    const removed = await removal(
      backend.changeDetails({ kind: "remove", name: "Phone" }),
    );
    expect(rowReads(api).map((c) => c.query)).toEqual([
      {
        ranges: ["'My details'!2:2"],
        fields: [
          "sheets(data(rowData(values(userEnteredValue,userEnteredFormat,note,dataValidation))))",
        ],
      },
    ]);
    expect(removed.styled).toEqual(original);
    await backend.changeDetails({ kind: "restore", removed });
    expect(cells()).toEqual(original);
  });

  it("a failed read of the row leaves the plain values for the restore", async () => {
    const { api, backend } = styledTab();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await backend.load();
    api.failOn(`spreadsheets/${api.spreadsheetId}`, 403);
    const removed = await removal(
      backend.changeDetails({ kind: "remove", name: "Phone" }),
    );
    expect(warn).toHaveBeenCalled();
    expect(removed.styled).toBeUndefined();
    await backend.changeDetails({ kind: "restore", removed });
    expect(normTable(api.tables().details)[1]).toEqual([
      "Phone",
      "1",
      "(computed)",
      "46082",
      "p",
    ]);
    expect(api.cellData(TAB, 1, 3).userEnteredValue).toEqual({
      numberValue: 46082,
    });
  });
});

describe("google-sheets details: a stale or refused write", () => {
  it("retries once when the tab has a new sheet id", async () => {
    const { api, backend } = withDetails(PAIRS);
    await backend.load();
    api.recreateSheet(TAB);
    const before = api.calls.length;
    await backend.changeDetails({ kind: "remove", name: "Phone" });
    expect(batches(api, before)).toHaveLength(2);
    expect(normTable(api.tables().details)).toEqual([
      ["Name", "Value"],
      ["GitHub", "2"],
    ]);
  });

  it("tells of a write before it goes out, and of nothing when there is none", async () => {
    const { api, backend } = withDetails(PAIRS);
    const sending = vi.fn(async () => {
      expect(batches(api)).toEqual([]);
    });
    const log = { sent: null, sending };
    await backend.changeDetails(
      { kind: "setValue", name: "Phone", value: "1" },
      log,
    );
    await rejection(
      backend.changeDetails({ kind: "remove", name: "Nope" }, log),
    );
    expect(sending).not.toHaveBeenCalled();
    const removed = await backend.changeDetails(
      { kind: "remove", name: "Phone" },
      log,
    );
    expect(removed?.styled).toBeDefined();
    expect(sending.mock.calls).toEqual([[{ removed }]]);
  });

  it("a detail that is gone is refused without a write", async () => {
    const { api, backend } = withDetails(PAIRS);
    const e = await rejection(
      backend.changeDetails({ kind: "remove", name: "Nope" }),
    );
    expect(e.code).toBe("RowNotFound");
    expect(batches(api)).toEqual([]);
  });
});
