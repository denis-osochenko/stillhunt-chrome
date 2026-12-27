import { afterEach, describe, expect, it, vi } from "vitest";
import { PREDEFINED_DETAILS } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { must } from "@@/test/helpers/must";
import {
  rejection,
  seedTables,
  setup as setupBackend,
} from "@@/test/helpers/sheets-backend";

const TITLE = "My details";
const TAB: Cell[][] = [
  ["Name", "Value", "Note"],
  ["Phone", "+48", "n"],
  ["GitHub", "g", ""],
];

function setup(details: Cell[][] | undefined = structuredClone(TAB)) {
  const s = setupBackend({ ...seedTables(), details });
  /** The requests of every batchUpdate sent so far. */
  const requests = () =>
    s.api.calls
      .filter((c) => c.path.endsWith(":batchUpdate"))
      .flatMap(
        (c) => (c.body as { requests: Array<Record<string, object>> }).requests,
      );
  return {
    ...s,
    requests,
    kinds: () => requests().map((r) => Object.keys(r)[0]),
  };
}

function withoutTab() {
  const s = setup();
  s.api.deleteSheet(TITLE);
  return s;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("reading the My details tab", () => {
  it("finds a tab another browser added after this one cached the tab list", async () => {
    const { api, backend } = setup();
    const tab = structuredClone(api.sheet(TITLE));
    api.deleteSheet(TITLE);
    expect((await backend.load()).schema).not.toHaveProperty("details");
    await api.fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${api.spreadsheetId}:batchUpdate`,
      {
        method: "POST",
        headers: { Authorization: "Bearer t" },
        body: JSON.stringify({
          requests: [
            { addSheet: { properties: { sheetId: 77, title: TITLE } } },
          ],
        }),
      },
    );
    Object.assign(api.sheet(TITLE), { ...tab, sheetId: 77 });
    expect((await backend.load()).schema.details).toHaveLength(2);
  });

  it("shows a number, a date or a boolean typed by hand as the sheet does", async () => {
    const { api, backend } = setup([
      ["Name", "Value"],
      ["Start", 46000],
      ["Phone", 48555010199],
      ["Remote", true],
      [2026, "year"],
    ]);
    api.sheet(TITLE).shown["1:1"] = "2025-12-09";
    api.sheet(TITLE).shown["3:1"] = "TRUE";
    expect((await backend.load()).schema.details).toEqual([
      { name: "Start", value: "2025-12-09" },
      { name: "Phone", value: "48555010199" },
      { name: "Remote", value: "TRUE" },
      { name: "2026", value: "year" },
    ]);
  });

  it("asks for the shown text only when a cell needs it", async () => {
    const { api, backend } = setup();
    await backend.load();
    expect(api.calls.filter((c) => c.path.includes("/values/"))).toEqual([]);
  });

  it("opening and reading a tracker without the tab writes nothing", async () => {
    const { api, backend, kinds } = withoutTab();
    await backend.load();
    await backend.load();
    expect(kinds()).toEqual([]);
    expect(api.sheetTitles()).not.toContain(TITLE);
  });
});

describe("writing the My details tab", () => {
  it("a value is one text cell", async () => {
    const { api, backend, requests } = setup();
    await backend.changeDetail({
      kind: "setValue",
      name: "Phone",
      value: "+1",
    });
    expect(requests()).toEqual([
      {
        updateCells: {
          start: { sheetId: api.sheetId(TITLE), rowIndex: 1, columnIndex: 1 },
          rows: [{ values: [{ userEnteredValue: { stringValue: "+1" } }] }],
          fields: "userEnteredValue",
        },
      },
    ]);
  });

  it("an unchanged value sends nothing", async () => {
    const { backend, requests } = setup();
    await backend.changeDetail({
      kind: "setValue",
      name: "Phone",
      value: "+48",
    });
    expect(requests()).toEqual([]);
  });

  it("the row is the one that has the name now", async () => {
    const { api, backend } = setup();
    await backend.load();
    const sheet = api.sheet(TITLE);
    sheet.values.splice(1, 0, ["New", "", ""], ["Other", "", ""]);
    await backend.changeDetail({
      kind: "setValue",
      name: "GitHub",
      value: "h",
    });
    expect(api.tables().details?.[4]?.slice(0, 2)).toEqual(["GitHub", "h"]);
  });

  it("the first change adds the tab in one batch: names, header style, text cells", async () => {
    const { api, backend, kinds } = withoutTab();
    await backend.load();
    await backend.changeDetail({ kind: "add", name: "Fax", value: "0" });
    expect(
      api.calls.filter((c) => c.path.endsWith(":batchUpdate")),
    ).toHaveLength(1);
    expect(must(kinds()[0])).toBe("addSheet");
    expect(api.tables().details?.map((r) => r[0])).toEqual([
      "Name",
      ...PREDEFINED_DETAILS,
      "Fax",
    ]);
    expect(api.headerStyle(TITLE)).toMatchObject({
      frozenRows: 1,
      cells: [{ bold: true }, { bold: true }],
    });
    expect(api.sheet(TITLE).columnFormats[1]).toEqual({ type: "TEXT" });
    expect((await backend.load()).schema.details).toHaveLength(7);
  });

  it("a blank tab is filled in place, growing a small grid", async () => {
    const { api, backend } = setup([]);
    Object.assign(api.sheet(TITLE), { rowCount: 1, columnCount: 1 });
    const id = api.sheetId(TITLE);
    await backend.changeDetail({ kind: "remove", name: "Website" });
    expect(api.sheetId(TITLE)).toBe(id);
    expect(api.sheet(TITLE)).toMatchObject({ rowCount: 6, columnCount: 2 });
    expect(api.tables().details).toHaveLength(6);
  });

  it("adding to a full grid adds a row first", async () => {
    const { api, backend } = setup();
    api.sheet(TITLE).rowCount = 3;
    await backend.changeDetail({ kind: "add", name: "Fax", value: "1" });
    expect(api.sheet(TITLE).rowCount).toBe(4);
    expect(api.tables().details?.[3]?.slice(0, 2)).toEqual(["Fax", "1"]);
  });

  it("removes the only row of a trimmed grid", async () => {
    const { api, backend } = setup([
      ["Name", "Value"],
      ["A", "1"],
    ]);
    Object.assign(api.sheet(TITLE), { rowCount: 2, frozenRows: 1 });
    await backend.changeDetail({ kind: "remove", name: "A" });
    expect((await backend.load()).schema.details).toEqual([]);
  });

  it("undo puts a row past the end of the grid back", async () => {
    const { api, backend } = setup();
    api.sheet(TITLE).rowCount = 3;
    const removed = must(
      await backend.changeDetail({ kind: "remove", name: "GitHub" }),
    );
    expect(api.sheet(TITLE).rowCount).toBe(2);
    await backend.changeDetail({ kind: "restore", detail: removed });
    expect(api.tables().details?.[2]?.slice(0, 2)).toEqual(["GitHub", "g"]);
  });

  it("undo brings a formula and a text cell that looks like one back as they were", async () => {
    const { api, backend } = setup([
      ["Name", "Value", "Note", "Count"],
      ["Phone", "=not a formula", "typed", 7],
    ]);
    api.sheet(TITLE).formulas["1:2"] = '=CONCAT("ty","ped")';
    const removed = must(
      await backend.changeDetail({ kind: "remove", name: "Phone" }),
    );
    expect(removed.cells).toEqual([
      "Phone",
      "=not a formula",
      { formula: '=CONCAT("ty","ped")' },
      7,
    ]);
    expect(api.sheet(TITLE).formulas).toEqual({});
    await backend.changeDetail({ kind: "restore", detail: removed });
    expect(api.sheet(TITLE).formulas).toEqual({
      "1:2": '=CONCAT("ty","ped")',
    });
    expect(api.tables().details?.[1]?.[1]).toBe("=not a formula");
    expect(api.tables().details?.[1]?.[3]).toBe(7);
  });

  it("a refused write changes nothing and reports why", async () => {
    const { api, backend } = setup();
    api.failOn(":batchUpdate", 403);
    const e = await rejection(
      backend.changeDetail({ kind: "remove", name: "Phone" }),
    );
    expect(e.code).toBe("Forbidden");
    expect(api.tables().details).toHaveLength(3);
  });
});
