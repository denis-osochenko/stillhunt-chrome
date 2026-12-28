import { describe, expect, it } from "vitest";
import { normTable } from "@@/test/contracts/backend/harness";
import { must } from "@@/test/helpers/must";
import { clientFor, seedTables, setup } from "@@/test/helpers/sheets-backend";
import { createFakeSheetsApi } from "@@/test/fakes/sheets/api";
import { seedDetailsTable } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { createSheetsTracker, SheetsBackend } from "./backend";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const TEXT = { type: "TEXT" };

const stored = (): Cell[][] => [
  ["Name", "Value", "Where"],
  ["Phone", "+48 555 010 199", "mobile"],
  ["GitHub", ""],
];

const withTab = (details: Cell[][] = stored()) =>
  setup({ ...seedTables(), details });

/** The batchUpdate requests sent since call number `from`. */
const requestsSince = (api: ReturnType<typeof setup>["api"], from: number) =>
  api.calls
    .slice(from)
    .filter((c) => c.path.endsWith(":batchUpdate"))
    .flatMap((c) => (c.body as { requests: Any[] }).requests);

describe("My details on Google Sheets: reading", () => {
  it("reads the tab in the one values:batchGet of a load, with no request of its own", async () => {
    const { api, backend } = withTab();
    const { details } = await backend.load();
    expect(details).toEqual([
      { name: "Phone", value: "+48 555 010 199" },
      { name: "GitHub", value: "" },
    ]);
    const batchGets = api.calls.filter((c) =>
      c.path.endsWith("/values:batchGet"),
    );
    expect(batchGets).toHaveLength(1);
    expect(batchGets[0]?.query["ranges"]).toContain("'My details'");
    expect(api.calls.some((c) => c.path.includes("My%20details"))).toBe(false);
  });

  it("finds the tab whatever the case of its title", async () => {
    const { api, backend } = withTab();
    api.renameSheet("My details", "MY DETAILS");
    expect((await backend.load()).details).toHaveLength(2);
  });

  it("a load of a tracker without the tab sends no write", async () => {
    const { api, backend } = setup();
    await backend.load();
    expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
    expect(api.sheetTitles()).not.toContain("My details");
  });

  it("a value typed into the sheet as a number or a date is read as the sheet shows it", async () => {
    const { api, backend } = withTab([
      ["Name", "Value"],
      ["Phone", 48555010199],
      ["Start", 46027],
      ["Email", "a@example.test"],
    ]);
    api.setShownAt("My details", 2, 1, "2026-01-05");
    expect((await backend.load()).details).toEqual([
      { name: "Phone", value: "48555010199" },
      { name: "Start", value: "2026-01-05" },
      { name: "Email", value: "a@example.test" },
    ]);
  });

  it("falls back to the raw value when the displayed values cannot be read", async () => {
    const { api, backend } = withTab([
      ["Name", "Value"],
      ["Start", 46027],
    ]);
    api.failOn("/values/'My%20details'", 500);
    api.failOn("/values/'My%20details'", 500);
    api.failOn("/values/'My%20details'", 500);
    expect((await backend.load()).details).toEqual([
      { name: "Start", value: "46027" },
    ]);
  });
});

describe("My details on Google Sheets: writes", () => {
  it("a changed value is one updateCells of that cell, as a string in plain-text format", async () => {
    const { api, backend } = withTab();
    await backend.load();
    const before = api.calls.length;
    await backend.changeDetail({
      kind: "value",
      name: "GitHub",
      value: "=1+1",
    });
    const requests = requestsSince(api, before);
    expect(requests).toHaveLength(1);
    expect(requests[0].updateCells).toEqual({
      start: {
        sheetId: api.sheetId("My details"),
        rowIndex: 2,
        columnIndex: 1,
      },
      rows: [
        {
          values: [
            {
              userEnteredValue: { stringValue: "=1+1" },
              userEnteredFormat: { numberFormat: TEXT },
            },
          ],
        },
      ],
      fields: "userEnteredValue,userEnteredFormat.numberFormat",
    });
    expect(api.tables().details?.[2]).toEqual(["GitHub", "=1+1"]);
    expect(api.numberFormatAt("My details", 2, 1)).toEqual(TEXT);
  });

  it("a changed name is one updateCells of the name cell, values only", async () => {
    const { api, backend } = withTab();
    const before = api.calls.length;
    await backend.changeDetail({ kind: "rename", name: "Phone", to: "Mobile" });
    const requests = requestsSince(api, before);
    expect(requests).toHaveLength(1);
    expect(requests[0].updateCells.start).toMatchObject({
      rowIndex: 1,
      columnIndex: 0,
    });
    expect(requests[0].updateCells.fields).toBe("userEnteredValue");
    expect(api.tables().details?.[1]).toEqual([
      "Mobile",
      "+48 555 010 199",
      "mobile",
    ]);
  });

  it("an unchanged value sends no batchUpdate", async () => {
    const { api, backend } = withTab();
    const before = api.calls.length;
    await backend.changeDetail({
      kind: "value",
      name: "Phone",
      value: " +48 555 010 199 ",
    });
    expect(requestsSince(api, before)).toEqual([]);
  });

  it("a new detail is written after the last row: the name cell and the value cell", async () => {
    const { api, backend } = withTab();
    const before = api.calls.length;
    await backend.changeDetail({ kind: "add", name: "Portfolio", value: "" });
    const requests = requestsSince(api, before);
    expect(requests.map((r) => Object.keys(r)[0])).toEqual([
      "updateCells",
      "updateCells",
    ]);
    expect(requests.map((r) => r.updateCells.start.rowIndex)).toEqual([3, 3]);
    expect(normTable(api.tables().details)).toEqual(
      normTable([...stored(), ["Portfolio"]]),
    );
    expect(api.numberFormatAt("My details", 3, 1)).toEqual(TEXT);
  });

  it("grows the grid first when the tab has no row left for a new detail", async () => {
    const { api, backend } = withTab();
    api.setRowCount("My details", 3);
    const before = api.calls.length;
    await backend.changeDetail({ kind: "add", name: "Portfolio", value: "p" });
    const requests = requestsSince(api, before);
    expect(requests[0]).toEqual({
      appendDimension: {
        sheetId: api.sheetId("My details"),
        dimension: "ROWS",
        length: 1,
      },
    });
    expect(api.tables().details?.[3]).toEqual(["Portfolio", "p"]);
  });

  it("removing deletes the row, and restoring inserts it again with its cells", async () => {
    const { api, backend } = withTab();
    const sheetId = api.sheetId("My details");
    let before = api.calls.length;
    const removed = await backend.changeDetail({
      kind: "remove",
      name: "Phone",
    });
    expect(requestsSince(api, before)).toEqual([
      {
        deleteDimension: {
          range: { sheetId, dimension: "ROWS", startIndex: 1, endIndex: 2 },
        },
      },
    ]);
    expect(removed).toMatchObject({
      row: 1,
      cells: ["Phone", "+48 555 010 199", "mobile"],
    });
    expect(normTable(api.tables().details)).toEqual(
      normTable(stored().filter((_, i) => i !== 1)),
    );

    before = api.calls.length;
    await backend.changeDetail({
      kind: "restore",
      row: 1,
      cells: removed?.cells ?? [],
    });
    const requests = requestsSince(api, before);
    expect(requests[0]).toEqual({
      insertDimension: {
        range: { sheetId, dimension: "ROWS", startIndex: 1, endIndex: 2 },
        inheritFromBefore: false,
      },
    });
    expect(normTable(api.tables().details)).toEqual(normTable(stored()));
  });

  it("Undo puts a formula and a date of the extra columns back as they were entered", async () => {
    const DATE = { type: "DATE", pattern: "yyyy-mm-dd" };
    const { api, backend } = withTab([
      ["Name", "Value", "Since", "Length"],
      ["Email", "e"],
      ["GitHub", "x", 46027, 1],
      ["Phone", "p"],
    ]);
    api.setNumberFormatAt("My details", 2, 2, DATE);
    api.setFormulaAt("My details", 2, 3, "=LEN(B3)");
    const sheetId = api.sheetId("My details");

    const removed = await backend.changeDetail({
      kind: "remove",
      name: "GitHub",
    });
    expect(removed?.entered).toEqual([
      { userEnteredValue: { stringValue: "GitHub" } },
      { userEnteredValue: { stringValue: "x" } },
      {
        userEnteredValue: { numberValue: 46027 },
        userEnteredFormat: { numberFormat: DATE },
      },
      { userEnteredValue: { formulaValue: "=LEN(B3)" } },
    ]);
    expect(api.formulaAt("My details", 2, 3)).toBeUndefined();

    const before = api.calls.length;
    await backend.changeDetail({ kind: "restore", ...must(removed) });
    expect(requestsSince(api, before)).toEqual([
      {
        insertDimension: {
          range: { sheetId, dimension: "ROWS", startIndex: 2, endIndex: 3 },
          inheritFromBefore: true,
        },
      },
      {
        updateCells: {
          start: { sheetId, rowIndex: 2, columnIndex: 0 },
          rows: [{ values: removed?.entered }],
          fields: "userEnteredValue,userEnteredFormat",
        },
      },
    ]);
    expect(api.formulaAt("My details", 2, 3)).toBe("=LEN(B3)");
    expect(api.numberFormatAt("My details", 2, 2)).toEqual(DATE);
    expect(api.tables().details?.[2]?.slice(0, 3)).toEqual([
      "GitHub",
      "x",
      46027,
    ]);
    expect(api.tables().details?.[3]?.slice(0, 2)).toEqual(["Phone", "p"]);
  });

  it("a removed row without extra columns costs no further read", async () => {
    const { api, backend } = withTab();
    const before = api.calls.length;
    const removed = await backend.changeDetail({
      kind: "remove",
      name: "GitHub",
    });
    expect(removed).toEqual({ row: 2, cells: ["GitHub"] });
    expect(
      api.calls
        .slice(before)
        .filter((c) => String(c.query["fields"]).includes("userEntered")),
    ).toEqual([]);
  });

  it("removes the row with its values alone when it cannot be read as entered", async () => {
    const { api } = withTab();
    const realFetch = api.fetch;
    const c = clientFor(async (input, init) =>
      String(input).includes("userEnteredValue")
        ? new Response("{}", { status: 500 })
        : realFetch(input, init),
    );
    const flaky = new SheetsBackend(c.client, api.spreadsheetId, {
      formatOnLoad: false,
    });
    const removed = await flaky.changeDetail({ kind: "remove", name: "Phone" });
    expect(removed).toEqual({
      row: 1,
      cells: ["Phone", "+48 555 010 199", "mobile"],
    });
    await flaky.changeDetail({ kind: "restore", ...must(removed) });
    expect(normTable(api.tables().details)).toEqual(normTable(stored()));
  });

  it("the first change on a tracker without the tab adds it, styled, with the predefined names and the change in one batch", async () => {
    const { api, backend } = setup();
    await backend.load();
    const before = api.calls.length;
    await backend.changeDetail({
      kind: "value",
      name: "Email",
      value: "alex@example.test",
    });
    const batches = api.calls
      .slice(before)
      .filter((c) => c.path.endsWith(":batchUpdate"));
    expect(batches).toHaveLength(1);
    const requests = (batches[0]?.body as { requests: Any[] }).requests;
    expect(Object.keys(requests[0])).toEqual(["addSheet"]);
    expect(requests[0].addSheet.properties.title).toBe("My details");
    const want = seedDetailsTable();
    (want[2] as string[])[1] = "alex@example.test";
    expect(normTable(api.tables().details)).toEqual(normTable(want));
    expect(api.headerStyle("My details")).toMatchObject({
      frozenRows: 1,
      cells: [{ bold: true }, { bold: true }],
    });
    // Every value cell is plain text, so a phone number typed in later keeps its plus and zeros.
    for (let row = 1; row < want.length; row++)
      expect(api.numberFormatAt("My details", row, 1)).toEqual(TEXT);
    // The next read sees the new tab.
    expect((await backend.load()).details).toContainEqual({
      name: "Email",
      value: "alex@example.test",
    });
  });

  it("a completely blank tab is filled in place, without a second tab", async () => {
    const { api, backend } = withTab([]);
    const before = api.calls.length;
    await backend.changeDetail({ kind: "remove", name: "Website" });
    expect(requestsSince(api, before).some((r) => "addSheet" in r)).toBe(false);
    expect(normTable(api.tables().details)).toEqual(
      normTable(seedDetailsTable().slice(0, -1)),
    );
  });

  it("a refused change sends no write", async () => {
    const { api, backend } = withTab();
    const before = api.calls.length;
    await expect(
      backend.changeDetail({ kind: "value", name: "Email", value: "x" }),
    ).rejects.toMatchObject({ code: "RowNotFound" });
    expect(requestsSince(api, before)).toEqual([]);
  });

  it("a tab deleted and re-created since the last read is written on a fresh read", async () => {
    const { api, backend } = withTab();
    await backend.load(); // caches the tab ids
    api.recreateSheet("My details");
    await backend.changeDetail({ kind: "value", name: "GitHub", value: "g" });
    expect(api.tables().details?.[2]).toEqual(["GitHub", "g"]);
  });
});

describe("a new tracker", () => {
  it("is created with the My details tab: header, predefined names, no values", async () => {
    const api = createFakeSheetsApi({ main: [] });
    const { client } = clientFor(api.fetch);
    const res = await createSheetsTracker(client, {
      title: "Job search",
      statusMode: "history",
    });
    expect(normTable(api.tables(res.spreadsheetId).details)).toEqual(
      normTable(seedDetailsTable()),
    );
    expect(api.numberFormatAt("My details", 3, 1, res.spreadsheetId)).toEqual(
      TEXT,
    );
    const backend = new SheetsBackend(client, res.spreadsheetId);
    expect((await backend.load()).details).toEqual(
      seedDetailsTable()
        .slice(1)
        .map(([name]) => ({ name, value: "" })),
    );
  });
});
