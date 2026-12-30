import { describe, expect, it } from "vitest";
import { PREDEFINED_DETAILS, REMOVED_DATA_MAX } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import type { FakeSheetsApi } from "@@/test/fakes/sheets/api";
import { rejection, seedTables, setup } from "@@/test/helpers/sheets-backend";
import { removeDetail, undoOf } from "@@/test/helpers/removed-detail";
import { ROW_CELL_FIELDS } from "./api-types";
import { inspectSpreadsheet } from "./inspect";

const TITLE = "My details";
const ID = 1005;
const H = ["Name", "Value"];
const PREDEFINED = PREDEFINED_DETAILS.map((name) => ({ name, value: "" }));
type Any = Record<string, Record<string, unknown>>;

const open = (details?: Cell[][]) =>
  setup({ ...seedTables(), ...(details ? { details } : {}) });
/** The requests of every batchUpdate, one list per batch. */
const batches = (api: FakeSheetsApi): Any[][] =>
  api.calls
    .filter((c) => c.path.endsWith(":batchUpdate"))
    .map((c) => (c.body as { requests: Any[] }).requests);
const kinds = (requests: Any[] | undefined): string[] =>
  (requests ?? []).map((r) => Object.keys(r)[0] ?? "");
const metaReads = (api: FakeSheetsApi): number =>
  api.calls.filter((c) => c.query.fields?.[0]?.startsWith("properties.title"))
    .length;
const setValue = (name: string, text: string) =>
  ({ kind: "set", name, field: "value", text }) as const;

it("what a change will do is told before it is sent: its answer can be lost", async () => {
  const { api, backend } = open([H, ["Email", "a"]]);
  let sent = -1;
  await backend.changeDetail(setValue("Email", "b"), {
    sending: async () => void (sent = batches(api).length),
  });
  expect([sent, batches(api).length]).toEqual([0, 1]);
});

it("nothing is sent when what it will do could not be stored", async () => {
  const { api, backend } = open([H, ["Email", "a"]]);
  await expect(
    backend.changeDetail(setValue("Email", "b"), {
      sending: async () => {
        throw new Error("storage is full");
      },
    }),
  ).rejects.toThrow("storage is full");
  expect(batches(api)).toEqual([]);
});

describe("the request of each edit", () => {
  it("a value change is one updateCells of one cell, as a stringValue", async () => {
    const { api, backend } = open([H, ["Email", "a"], ["Phone", "b"]]);
    await backend.changeDetail(setValue("Phone", "+48 555"));
    expect(batches(api)).toEqual([
      [
        {
          updateCells: {
            start: { sheetId: ID, rowIndex: 2, columnIndex: 1 },
            rows: [
              { values: [{ userEnteredValue: { stringValue: "+48 555" } }] },
            ],
            fields: "userEnteredValue",
          },
        },
      ],
    ]);
  });

  it("an emptied value clears the cell; an unchanged one sends nothing", async () => {
    const { api, backend } = open([H, ["Email", "a"]]);
    await backend.changeDetail(setValue("Email", "a"));
    expect(batches(api)).toEqual([]);
    await backend.changeDetail(setValue("Email", ""));
    expect(batches(api)).toMatchObject([
      [{ updateCells: { rows: [{ values: [{}] }] } }],
    ]);
  });

  it("a new detail writes only its filled cells", async () => {
    const { api, backend } = open([
      ["Own", "Value", "Name"],
      ["x", "1", "A"],
    ]);
    await backend.changeDetail({ kind: "add", name: "B", value: "" });
    await backend.changeDetail({ kind: "add", name: "C", value: "3" });
    const starts = batches(api).map((b) =>
      b.map((r) => r["updateCells"]?.["start"]),
    );
    expect(starts).toEqual([
      [{ sheetId: ID, rowIndex: 2, columnIndex: 2 }],
      [
        { sheetId: ID, rowIndex: 3, columnIndex: 1 },
        { sheetId: ID, rowIndex: 3, columnIndex: 2 },
      ],
    ]);
  });

  it("the first change of a missing tab is one batch: the tab at the end, styled, as text", async () => {
    const { api, backend } = open();
    await backend.changeDetail(setValue("Phone", "007"));
    const sent = batches(api);
    expect(sent.map(kinds)).toEqual([
      [
        "addSheet",
        "repeatCell",
        "updateSheetProperties",
        "repeatCell",
        "updateCells",
      ],
    ]);
    expect(sent[0]?.[0]).toEqual({
      addSheet: { properties: { sheetId: 1004, title: TITLE } },
    });
    expect(api.sheetTitles().at(-1)).toBe(TITLE);
    expect(api.headerStyle(TITLE)).toMatchObject({
      frozenRows: 1,
      cells: [{ bold: true }, { bold: true }],
    });
    expect(api.tab(TITLE).numberFormat(3, 1)).toEqual({ type: "TEXT" });
    expect(api.tables().details?.[3]).toEqual(["Phone", "007"]);
  });

  it("a blank tab is seeded in place, and grows when it is too small", async () => {
    const { api, backend } = open([["", ""]]);
    api.tab(TITLE).setGrid(3, 1);
    await backend.changeDetail(setValue("Website", "w"));
    expect(kinds(batches(api)[0])).not.toContain("addSheet");
    expect(api.tables().details?.at(-1)).toEqual(["Website", "w"]);
    expect(api.tab(TITLE).rowCount()).toBe(7);
  });

  it("a tab with a header gets no format of ours", async () => {
    const { api, backend } = open([H]);
    await backend.changeDetail({ kind: "add", name: "A", value: "1" });
    expect(kinds(batches(api).flat())).toEqual(["updateCells", "updateCells"]);
  });
});

describe("the grid", () => {
  it("a full one grows for a new detail, and only then is the metadata read again", async () => {
    const { api, backend } = open([H, ["A", "1"]]);
    api.tab(TITLE).setGrid(3, 2);
    await backend.changeDetail({ kind: "add", name: "B", value: "" });
    await backend.load();
    expect(metaReads(api)).toBe(1);
    await backend.changeDetail({ kind: "add", name: "C", value: "3" });
    expect(kinds(batches(api).at(-1))).toEqual([
      "appendDimension",
      "updateCells",
      "updateCells",
    ]);
    expect(api.tab(TITLE).rowCount()).toBe(4);
    await backend.load();
    expect(metaReads(api)).toBe(2);
  });

  it("grows by a column when the values have none yet", async () => {
    const { api, backend } = open([
      ["Name", "Note"],
      ["A", "n"],
    ]);
    api.tab(TITLE).setGrid(9, 2);
    await backend.changeDetail(setValue("A", "1"));
    expect(api.tables().details).toEqual([
      ["Name", "Note"],
      ["A", "n", "1"],
    ]);
    await backend.changeDetail({ kind: "add", name: "B", value: "2" });
    expect(api.tab(TITLE).columnCount()).toBe(3);
  });

  it("the only row that is not frozen can be removed and put back", async () => {
    const { api, backend } = open([H, ["A", "1"]]);
    api.tab(TITLE).setGrid(2, 2);
    api.tab(TITLE).setFrozenRows(1);
    const { removed } = await removeDetail(backend, "A");
    expect(kinds(batches(api)[0])).toEqual([
      "appendDimension",
      "deleteDimension",
    ]);
    expect(api.tables().details).toEqual([H]);
    await backend.changeDetail(undoOf({ removed }));
    expect((await backend.load()).details).toEqual([{ name: "A", value: "1" }]);
  });

  it("a last row that was removed from a full grid comes back past its end", async () => {
    const { api, backend } = open([H, ["A", "1"], ["B", "2"]]);
    api.tab(TITLE).setGrid(3, 2);
    const { removed } = await removeDetail(backend, "B");
    await backend.changeDetail(undoOf({ removed }));
    expect(kinds(batches(api).at(-1))).toEqual([
      "appendDimension",
      "insertDimension",
      "updateCells",
    ]);
    expect(api.tables().details).toEqual([H, ["A", "1"], ["B", "2"]]);
  });

  it.each([
    [
      "the last detail",
      "B",
      [H, ["A", "1"], ["B", "2"], ["C", "3"], ["D", "4"]],
    ],
    ["the only detail", "A", [H, ["A", "1"], ["C", "3"], ["D", "4"]]],
  ])(
    "rows added by hand since the metadata was cached are never written over when %s comes back",
    async (_, name, expected) => {
      const before = expected.slice(0, name === "B" ? 3 : 2);
      const { api, backend } = open(before);
      const tab = api.tab(TITLE);
      tab.setGrid(before.length, 2);
      const { removed } = await removeDetail(backend, name);
      await backend.load(); // caches the size of the shorter grid
      tab.setGrid(before.length + 1, 2);
      tab.setValues([...before.slice(0, -1), ["C", "3"], ["D", "4"]]);
      const { details } = await backend.changeDetail(undoOf({ removed }));
      expect(api.tables().details).toEqual(expected);
      expect((await backend.load()).details).toEqual(details);
    },
  );

  it("rows deleted by hand since the metadata was cached: the write runs once more", async () => {
    const { api, backend } = open([H, ["A", "1"]]);
    await backend.load();
    api.tab(TITLE).setGrid(2, 2);
    await backend.changeDetail({ kind: "add", name: "B", value: "2" });
    expect(api.tables().details).toEqual([H, ["A", "1"], ["B", "2"]]);
  });
});

describe("a removed row", () => {
  const decorated = () => {
    const s = open([
      [...H, "Own"],
      ["A", "1"],
      ["B", 46381, 4],
      ["C", "3"],
    ]);
    const tab = s.api.tab(TITLE);
    tab.setFormula(2, 2, "=2+2");
    tab.setNote(2, 2, "mine");
    tab.setShown(2, 1, "2026-12-25");
    tab.setNumberFormat(2, 1, { type: "DATE" });
    s.api.setFill(TITLE, 2, 2, "#FF0000");
    return s;
  };

  it("comes back with its formula, fill, note and typed value", async () => {
    const { api, backend } = decorated();
    const { removed } = await removeDetail(backend, "B");
    expect(removed).toMatchObject({ name: "B", value: "2026-12-25" });
    expect(api.tables().details).toHaveLength(3);
    await backend.changeDetail(undoOf({ removed }));
    expect(api.tables().details?.[2]).toEqual(["B", 46381, 4]);
    const tab = api.tab(TITLE);
    expect(tab.formula(2, 2)).toBe("=2+2");
    expect(tab.note(2, 2)).toBe("mine");
    expect(tab.fill(2, 2)).toBe("#FF0000");
    expect(tab.numberFormat(2, 1)).toEqual({ type: "DATE" });
    const [insert, write] = batches(api).at(-1) ?? [];
    expect(insert?.["insertDimension"]).toMatchObject({
      range: { startIndex: 2, endIndex: 3 },
      inheritFromBefore: true,
    });
    expect(write?.["updateCells"]).toMatchObject({
      start: { rowIndex: 2, columnIndex: 0 },
      fields: ROW_CELL_FIELDS,
    });
  });

  it("directly below the header it does not take the header's look", async () => {
    const { api, backend } = open([H, ["A", "1"], ["B", "2"]]);
    const { removed } = await removeDetail(backend, "A");
    await backend.changeDetail(undoOf({ removed }));
    expect(batches(api).at(-1)?.[0]?.["insertDimension"]).toMatchObject({
      inheritFromBefore: false,
    });
  });

  it("too large to hand over: only its name and value come back", async () => {
    const { api, backend } = open([
      [...H, "Own"],
      ["A", "1", "x".repeat(REMOVED_DATA_MAX)],
    ]);
    const { removed } = await removeDetail(backend, "A");
    expect(removed).not.toHaveProperty("data");
    await backend.changeDetail(undoOf({ removed }));
    expect(api.tables().details?.[1]).toEqual(["A", "1"]);
  });
});

describe("the displayed text", () => {
  it("numbers, dates and booleans typed by hand are read as the sheet shows them", async () => {
    const { api, backend } = open([H, ["Born", 36526], ["Relocate", true]]);
    api.tab(TITLE).setShown(1, 1, "1 Jan 2000");
    expect((await backend.load()).details).toEqual([
      { name: "Born", value: "1 Jan 2000" },
      { name: "Relocate", value: "TRUE" },
    ]);
  });

  it("a failed read of it fails the load, and no value is read as a serial number", async () => {
    const { api, backend } = open([H, ["Born", 36526]]);
    api.failOn(encodeURIComponent(`'${TITLE}'`), 400);
    await expect(backend.load()).rejects.toMatchObject({ code: "Unknown" });
  });

  it("a tab of text costs no extra request", async () => {
    const { api, backend } = open([H, ["Phone", "007"]]);
    await backend.load();
    expect(
      api.calls.filter((c) =>
        c.path.endsWith(encodeURIComponent(`'${TITLE}'`)),
      ),
    ).toEqual([]);
  });
});

describe("a tab changed by hand after the metadata was cached", () => {
  it("added: seen by the next load", async () => {
    const { api, backend } = open();
    expect((await backend.load()).details).toEqual(PREDEFINED);
    api.addSheet("my details", [H, ["A", "1"]]);
    expect((await backend.load()).details).toEqual([{ name: "A", value: "1" }]);
  });

  it("added just before the first change: the change goes to it", async () => {
    const { api, backend } = open();
    await backend.load();
    api.addSheet(TITLE, [H, ["A", "1"]]);
    await backend.changeDetail(setValue("A", "2"));
    expect(api.tables().details).toEqual([H, ["A", "2"]]);
  });

  it("recreated: the write finds the new one", async () => {
    const { api, backend } = open([H, ["A", "1"]]);
    await backend.load();
    api.recreateSheet(TITLE);
    await backend.changeDetail(setValue("A", "2"));
    expect(api.tables().details).toEqual([H, ["A", "2"]]);
  });

  it("renamed or deleted: read as missing", async () => {
    const { api, backend } = open([H, ["A", "1"]]);
    await backend.load();
    api.tab(TITLE).rename("Old details");
    expect((await backend.load()).details).toEqual(PREDEFINED);
    await backend.changeDetail(setValue("Email", "e"));
    expect(api.sheetTitles()).toContain(TITLE);
    api.deleteSheet(TITLE);
    expect((await backend.load()).details).toEqual(PREDEFINED);
  });
});

describe("reads write nothing", () => {
  it("a read-only load reads the details and sends no write", async () => {
    const { api, backend } = open([H, ["A", "1"]]);
    expect((await backend.load()).details).toEqual([{ name: "A", value: "1" }]);
    expect(batches(api)).toEqual([]);
  });

  it("the tab is not listed as missing when a spreadsheet is opened", async () => {
    const { api, client } = open();
    expect(
      (await inspectSpreadsheet(client, api.spreadsheetId)).missingTabs,
    ).toEqual(["Categories"]);
    expect(batches(api)).toEqual([]);
  });

  it("a main tab titled My details is not read as details", async () => {
    const { api, backend } = setup(
      { main: seedTables().main },
      { mainTitle: TITLE },
    );
    expect((await backend.load()).details).toEqual(PREDEFINED);
    const err = await rejection(backend.changeDetail(setValue("Phone", "1")));
    expect(err.code).toBe("Unknown");
    expect(api.sheetTitles()).toEqual([TITLE]);
  });
});
