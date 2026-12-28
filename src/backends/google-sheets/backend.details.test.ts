import { afterEach, describe, expect, it, vi } from "vitest";
import { normTable } from "@@/test/contracts/backend/harness";
import type { FakeCall } from "@@/test/fakes/sheets/api";
import { must } from "@@/test/helpers/must";
import {
  clientFor,
  rejection,
  seedTables,
  setup,
  TODAY,
} from "@@/test/helpers/sheets-backend";
import {
  DETAILS_TITLE,
  SEED_DETAIL_NAMES,
  type RemovedDetail,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { SheetsBackend } from "./backend";
import { inspectSpreadsheet } from "./inspect";

afterEach(() => {
  vi.restoreAllMocks();
});

const TEXT = { type: "TEXT" };
const TAB: Cell[][] = [
  ["Name", "Value"],
  ["GitHub", "one"],
  ["Phone", "two"],
];
/** A values.get of the tab; its batchGet is a different path. */
const TAB_PATH = "/values/'My%20details'";

function withTab(
  values: Cell[][] = TAB,
  grid: { rowCount?: number; columnCount?: number } = {},
) {
  const s = setup(seedTables(), {
    extraTabs: [{ title: DETAILS_TITLE, values, ...grid }],
  });
  const stored = () => normTable(s.api.tab(DETAILS_TITLE)?.values);
  /** Freezes rows as a user would. */
  const freeze = (frozenRowCount: number) =>
    s.client.post(`spreadsheets/${s.api.spreadsheetId}:batchUpdate`, {
      requests: [
        {
          updateSheetProperties: {
            properties: {
              sheetId: s.api.sheetId(DETAILS_TITLE),
              gridProperties: { frozenRowCount },
            },
            fields: "gridProperties.frozenRowCount",
          },
        },
      ],
    });
  return { ...s, stored, freeze };
}

type Api = ReturnType<typeof setup>["api"];
const kindOf = (c: FakeCall): string =>
  c.path.endsWith(TAB_PATH)
    ? `tab ${String(c.query.valueRenderOption?.[0])}`
    : c.path.endsWith(":batchUpdate")
      ? "batchUpdate"
      : c.path.endsWith("values:batchGet")
        ? "batchGet"
        : "metadata";
/** The kinds of the calls `run` makes. */
async function callsOf(api: Api, run: () => Promise<unknown>) {
  const before = api.calls.length;
  await run();
  return api.calls.slice(before).map(kindOf);
}
const batches = (api: Api) =>
  api.calls
    .filter((c) => c.path.endsWith(":batchUpdate"))
    .map((c) => (c.body as { requests: object[] }).requests);

describe("SheetsBackend changeDetails", () => {
  it("a rename sends one batchUpdate with one updateCells of one cell, stored with the TEXT format", async () => {
    const { api, backend, stored } = withTab();
    await backend.changeDetails({ kind: "rename", name: "github", to: "Git" });
    expect(batches(api)).toEqual([
      [
        {
          updateCells: {
            start: {
              sheetId: api.sheetId(DETAILS_TITLE),
              rowIndex: 1,
              columnIndex: 0,
            },
            rows: [
              {
                values: [
                  {
                    userEnteredValue: { stringValue: "Git" },
                    userEnteredFormat: { numberFormat: TEXT },
                  },
                ],
              },
            ],
            fields: "userEnteredValue,userEnteredFormat.numberFormat",
          },
        },
      ],
    ]);
    expect(stored()).toEqual([["Name", "Value"], ["Git", "one"], TAB[2]]);
    const formats = must(api.tab(DETAILS_TITLE)).formats;
    expect(formats[1]).toEqual([TEXT]);
    expect(formats[2]).toEqual([]);
  });

  it("a change reads the metadata and the My details tab only", async () => {
    const { api, backend } = withTab();
    const change = (value: string) => () =>
      backend.changeDetails({ kind: "setValue", name: "Phone", value });
    expect(await callsOf(api, change("3"))).toEqual([
      "metadata",
      "tab UNFORMATTED_VALUE",
      "batchUpdate",
    ]);
    // Fresh each time: a cached sheet id can belong to a tab that has another title by now.
    expect(await callsOf(api, change("4"))).toEqual([
      "metadata",
      "tab UNFORMATTED_VALUE",
      "batchUpdate",
    ]);
  });

  it("a change that leaves the cell as it is sends no batchUpdate", async () => {
    const { api, backend } = withTab();
    await backend.changeDetails({
      kind: "setValue",
      name: "Phone",
      value: " two ",
    });
    await backend.changeDetails({
      kind: "rename",
      name: "phone",
      to: "Phone",
    });
    expect(batches(api)).toEqual([]);
  });

  it("a refused change sends no batchUpdate", async () => {
    const { api, backend } = withTab();
    const e = await rejection(
      backend.changeDetails({ kind: "remove", name: "Blog" }),
    );
    expect(e.code).toBe("DetailNotFound");
    expect(batches(api)).toEqual([]);
  });

  it("the first change sends addSheet and the cells in one batchUpdate", async () => {
    const { api, backend } = setup();
    const kinds = await callsOf(api, () =>
      backend.changeDetails({ kind: "setValue", name: "Email", value: "a@b" }),
    );
    expect(kinds).toEqual(["metadata", "batchUpdate"]);
    expect(must(batches(api)[0])[0]).toEqual({
      addSheet: { properties: { sheetId: 1004, title: DETAILS_TITLE } },
    });
    const tab = must(api.tab(DETAILS_TITLE));
    expect(normTable(tab.values)).toEqual([
      ["Name", "Value"],
      ...SEED_DETAIL_NAMES.map((n) => (n === "Email" ? [n, "a@b"] : [n])),
    ]);
    expect(tab.formats).toEqual(tab.values.map(() => [TEXT, TEXT]));
    const style = api.headerStyle(DETAILS_TITLE);
    expect(style.frozenRows).toBe(1);
    expect(style.cells.map((c) => c.bold)).toEqual([true, true]);
    // The next load finds the tab.
    const { details } = await backend.load();
    expect(must(details)[1]).toEqual({ name: "Email", value: "a@b", row: 3 });
  });

  it("a failing first batchUpdate leaves no tab behind", async () => {
    const { api, backend } = setup();
    const before = api.sheetTitles();
    api.failOn(":batchUpdate", 500);
    const e = await rejection(
      backend.changeDetails({ kind: "add", name: "Blog", value: "x" }),
    );
    expect(e.code).toBe("Offline");
    expect(batches(api)).toHaveLength(1); // a write is never repeated
    expect(api.sheetTitles()).toEqual(before);
  });

  it("a tab added by hand after the metadata was cached is read by the next load and written by the next change", async () => {
    const { api, backend } = setup();
    await backend.load();
    api.addTab(DETAILS_TITLE, TAB);
    expect((await backend.load()).details).toEqual([
      { name: "GitHub", value: "one", row: 2 },
      { name: "Phone", value: "two", row: 3 },
    ]);

    const other = setup();
    await other.backend.load();
    other.api.addTab(DETAILS_TITLE, TAB);
    await other.backend.changeDetails({ kind: "remove", name: "GitHub" });
    expect(normTable(other.api.tab(DETAILS_TITLE)?.values)).toEqual([
      ["Name", "Value"],
      ["Phone", "two"],
    ]);
  });

  it("a tab another browser adds between the read and the write is written after one retry", async () => {
    const s = setup();
    await s.backend.load();
    let raced = false;
    const racing: typeof fetch = async (input, init) => {
      if (!raced && init?.method === "POST") {
        raced = true;
        s.api.addTab(DETAILS_TITLE, TAB);
      }
      return s.api.fetch(input, init);
    };
    const backend = new SheetsBackend(
      clientFor(racing).client,
      s.api.spreadsheetId,
      { today: () => TODAY, formatOnLoad: false },
    );
    await backend.load();
    await backend.changeDetails({
      kind: "setValue",
      name: "GitHub",
      value: "new",
    });
    expect(raced).toBe(true);
    expect(normTable(s.api.tab(DETAILS_TITLE)?.values)).toEqual([
      ["Name", "Value"],
      ["GitHub", "new"],
      ["Phone", "two"],
    ]);
  });

  it("a deleted and re-created tab is written at once", async () => {
    const { api, backend, stored } = withTab();
    await backend.load();
    api.recreateSheet(DETAILS_TITLE);
    const kinds = await callsOf(api, () =>
      backend.changeDetails({ kind: "setValue", name: "Phone", value: "3" }),
    );
    expect(kinds).toEqual(["metadata", "tab UNFORMATTED_VALUE", "batchUpdate"]);
    expect(stored()).toEqual([TAB[0], TAB[1], ["Phone", "3"]]);
  });

  it("a change after the tab was renamed and another took its title is written to the new tab only", async () => {
    const { api, backend, stored } = withTab();
    await backend.load();
    api.renameSheet(DETAILS_TITLE, "Old");
    const next: Cell[][] = [
      ["Name", "Value"],
      ["Email", "a@b.c"],
      ["Phone", "9"],
    ];
    api.addTab(DETAILS_TITLE, next);
    await backend.changeDetails({ kind: "remove", name: "Email" });
    expect(normTable(api.tab("Old")?.values)).toEqual(TAB);
    expect(stored()).toEqual([next[0], next[2]]);
  });

  it("a tab deleted after the metadata was cached reads as missing, for a load and for a change", async () => {
    const { api, backend, stored } = withTab();
    await backend.load();
    api.deleteSheet(DETAILS_TITLE);
    expect(must((await backend.load()).details).map((d) => d.name)).toEqual([
      ...SEED_DETAIL_NAMES,
    ]);
    expect(api.tab(DETAILS_TITLE)).toBeUndefined();

    const other = withTab();
    await other.backend.load();
    other.api.deleteSheet(DETAILS_TITLE);
    const change = { kind: "setValue", name: "Phone", value: "3" } as const;
    await other.backend.changeDetails(change);
    expect(other.stored()).toContainEqual(["Phone", "3"]);
    expect(other.stored()).toHaveLength(7);
    expect(stored()).toEqual([]);
  });
});

describe("SheetsBackend My details: grid size", () => {
  it("adds, one after the other, to a tab whose grid is full", async () => {
    const { api, backend, stored } = withTab(TAB, {
      rowCount: 3,
      columnCount: 2,
    });
    await backend.changeDetails({ kind: "add", name: "Blog", value: "x" });
    await backend.changeDetails({ kind: "add", name: "Site", value: "y" });
    expect(stored()).toEqual([...TAB, ["Blog", "x"], ["Site", "y"]]);
    expect(must(api.tab(DETAILS_TITLE)).rowCount).toBe(5);
    expect(batches(api)).toHaveLength(2);
  });

  it("removes the only row of a tight tab with a frozen header, and restores it", async () => {
    const { api, backend, stored, freeze } = withTab(TAB.slice(0, 2), {
      rowCount: 2,
      columnCount: 2,
    });
    await freeze(1);
    const { removed } = await backend.changeDetails({
      kind: "remove",
      name: "GitHub",
    });
    expect(stored()).toEqual([TAB[0]]);
    expect((await backend.load()).details).toEqual([]);
    await backend.changeDetails({ kind: "restore", ...must(removed) });
    expect(stored()).toEqual(TAB.slice(0, 2));
    expect(batches(api)).toHaveLength(1 + 2); // no retry
  });

  it("removes a row when the user froze more rows than the header", async () => {
    const { api, backend, stored, freeze } = withTab(TAB, { rowCount: 3 });
    await freeze(2);
    await backend.changeDetails({ kind: "remove", name: "Phone" });
    expect(stored()).toEqual(TAB.slice(0, 2));
    expect(batches(api)).toHaveLength(1 + 1);
  });

  it("restores the last row of a full grid, and one whose place lies past its end", async () => {
    const { api, backend, stored } = withTab(TAB, {
      rowCount: 3,
      columnCount: 2,
    });
    const { removed } = await backend.changeDetails({
      kind: "remove",
      name: "Phone",
    });
    await backend.changeDetails({ kind: "restore", ...must(removed) });
    expect(stored()).toEqual(TAB);
    await backend.changeDetails({
      kind: "restore",
      name: "Blog",
      value: "x",
      row: 9,
      after: "Phone",
    });
    expect(stored()).toEqual([...TAB, [], [], [], [], [], ["Blog", "x"]]);
    expect(batches(api)).toHaveLength(3);
  });

  it("restores the cells of the user's columns, also when the grid has become narrower", async () => {
    const wide = [
      ["Name", "Value", "Mine", "", "More"],
      ["GitHub", "one", "a", "", "b"],
      ["Phone", "two"],
    ];
    const { backend, stored } = withTab(wide);
    const { removed } = await backend.changeDetails({
      kind: "remove",
      name: "GitHub",
    });
    await backend.changeDetails({ kind: "restore", ...must(removed) });
    expect(stored()).toEqual(wide);

    const narrow = withTab([TAB[0], TAB[2]] as Cell[][], { columnCount: 2 });
    await narrow.backend.changeDetails({ kind: "restore", ...must(removed) });
    expect(narrow.stored()).toEqual([TAB[0], wide[1], TAB[2]]);
    expect(must(narrow.api.tab(DETAILS_TITLE)).columnCount).toBe(5);
  });

  it("writes a value into a tab of one column", async () => {
    const { backend, stored } = withTab([["Name"], ["GitHub"]], {
      columnCount: 1,
    });
    await backend.changeDetails({
      kind: "setValue",
      name: "GitHub",
      value: "x",
    });
    expect(stored()).toEqual([["Name"], ["GitHub", "x"]]);
  });

  it("fills a blank tab of one cell", async () => {
    const { api, backend, stored } = withTab([], {
      rowCount: 1,
      columnCount: 1,
    });
    await backend.changeDetails({ kind: "remove", name: "Website" });
    expect(stored()).toEqual([
      ["Name", "Value"],
      ...SEED_DETAIL_NAMES.filter((n) => n !== "Website").map((n) => [n]),
    ]);
    expect(api.headerStyle(DETAILS_TITLE).frozenRows).toBe(1);
  });
});

describe("SheetsBackend My details: Remove, then Undo, with the user's own columns", () => {
  /** What a user can keep next to a detail, column C on. */
  const OWN = [
    { userEnteredValue: { numberValue: 5 } },
    {
      userEnteredValue: { numberValue: 46381 },
      userEnteredFormat: {
        numberFormat: { type: "DATE", pattern: "yyyy-mm-dd" },
      },
    },
    { userEnteredValue: { boolValue: true } },
    {
      userEnteredValue: { formulaValue: "=C2*2" },
      userEnteredFormat: {
        backgroundColor: { green: 1 },
        textFormat: { bold: true },
      },
    },
    {},
    {
      userEnteredValue: { stringValue: "on a list" },
      note: "mine",
      dataValidation: { condition: { type: "BOOLEAN" } },
    },
    // Nothing to read in it, but still the user's.
    { userEnteredFormat: { backgroundColor: { red: 1 } } },
  ];
  const withOwn = () => {
    const s = withTab([["Name", "Value"], ["GitHub", "one"], ["Phone"]]);
    OWN.forEach((data, i) => {
      s.api.setCell(DETAILS_TITLE, 1, i + 2, data);
    });
    s.api.setShownAt(DETAILS_TITLE, 1, 3, "2026-12-25");
    const own = (row0: number) =>
      OWN.map((_, i) => s.api.cell(DETAILS_TITLE, row0, i + 2));
    return { ...s, own };
  };

  it("gives numbers, dates, booleans, formulas, formats, notes and rules back as they were", async () => {
    const { backend, own } = withOwn();
    expect(own(1)).toEqual(OWN);
    const { removed } = await backend.changeDetails({
      kind: "remove",
      name: "GitHub",
    });
    expect(own(1)).toEqual(OWN.map(() => ({})));
    await backend.changeDetails({ kind: "restore", ...must(removed) });
    expect(own(1)).toEqual(OWN);
  });

  it("gives them back also through the worker's queue, which stores JSON, and in a tab made anew", async () => {
    const { api, backend, own } = withOwn();
    const { removed } = await backend.changeDetails({
      kind: "remove",
      name: "GitHub",
    });
    api.deleteSheet(DETAILS_TITLE);
    await backend.changeDetails({
      kind: "restore",
      ...(JSON.parse(
        JSON.stringify({ ...must(removed), others: 1 }),
      ) as RemovedDetail),
    });
    expect(own(1)).toEqual(OWN);
  });

  it("deletes nothing when the row's cells cannot be read first", async () => {
    const { api, own, stored } = withOwn();
    const before = stored();
    const offline = clientFor((async (input, init) => {
      if (String(input).includes("userEnteredValue"))
        throw new TypeError("Failed to fetch");
      return api.fetch(input, init);
    }) as typeof fetch);
    const error = await rejection(
      new SheetsBackend(offline.client, api.spreadsheetId).changeDetails({
        kind: "remove",
        name: "GitHub",
      }),
    );
    expect(error.code).toBe("Offline"); // retried by the queue
    expect(batches(api)).toEqual([]);
    expect(stored()).toEqual(before);
    expect(own(1)).toEqual(OWN);
  });
});

describe("SheetsBackend My details: cells that are not text", () => {
  const typed = () => {
    const s = withTab([
      ["Name", "Value"],
      ["Born", 46381],
      [2024, true],
      ["Phone", "0123"],
    ]);
    s.api.setShownAt(DETAILS_TITLE, 1, 1, "25 Dec 2026");
    s.api.setShownAt(DETAILS_TITLE, 2, 0, "2,024");
    return s;
  };

  it("a hand-typed date is read as the sheet shows it, with exactly one more request", async () => {
    const { api, backend } = typed();
    let details;
    const kinds = await callsOf(api, async () => {
      ({ details } = await backend.load());
    });
    expect(details).toEqual([
      { name: "Born", value: "25 Dec 2026", row: 2 },
      { name: "2,024", value: "TRUE", row: 3 },
      { name: "Phone", value: "0123", row: 4 },
    ]);
    expect(kinds).toEqual(["metadata", "batchGet", "tab FORMATTED_VALUE"]);
  });

  it("a change finds a name and answers a removed row as the sheet shows them", async () => {
    const { api, backend } = typed();
    let answer;
    const kinds = await callsOf(api, async () => {
      answer = await backend.changeDetails({ kind: "remove", name: "2,024" });
    });
    expect(answer).toEqual({
      removed: { name: "2,024", value: "TRUE", row: 3, after: "Born" },
    });
    expect(kinds).toEqual([
      "metadata",
      "tab UNFORMATTED_VALUE",
      "tab FORMATTED_VALUE",
      "metadata", // the row's own cells
      "batchUpdate",
    ]);
    // The other rows keep their own cells: nothing is converted.
    expect(must(api.tab(DETAILS_TITLE)).values[1]).toEqual(["Born", 46381]);
  });

  it("a text-only tab causes no display read", async () => {
    const { api, backend } = withTab();
    expect(await callsOf(api, () => backend.load())).toEqual([
      "metadata",
      "batchGet",
    ]);
  });

  it("a failed display read falls back to the raw text and the load succeeds", async () => {
    const { api, backend } = typed();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    api.failOn(TAB_PATH, 400);
    expect((await backend.load()).details).toEqual([
      { name: "Born", value: "46381", row: 2 },
      { name: "2024", value: "true", row: 3 },
      { name: "Phone", value: "0123", row: 4 },
    ]);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("SheetsBackend My details: reads never make the tab", () => {
  it("load and open of a tracker without the tab send no write that names it", async () => {
    const { api, backend, client } = setup(
      { main: seedTables().main },
      {},
      { formatOnLoad: true },
    );
    await inspectSpreadsheet(client, api.spreadsheetId);
    await backend.ensureSchema();
    await backend.ensureFormatting();
    await backend.load();
    expect(batches(api).length).toBeGreaterThan(0);
    expect(JSON.stringify(batches(api))).not.toContain(DETAILS_TITLE);
    expect(api.sheetTitles()).not.toContain(DETAILS_TITLE);
  });

  it("a spreadsheet whose main tab is titled My details reads details as missing", async () => {
    const { api, backend } = setup(seedTables(), { mainTitle: DETAILS_TITLE });
    const { rows, details } = await backend.load();
    expect(rows).toHaveLength(2);
    expect(must(details).map((d) => d.name)).toEqual([...SEED_DETAIL_NAMES]);
    // Details cannot be stored there: the change fails and the job table stays.
    const main = api.tables().main;
    await rejection(
      backend.changeDetails({ kind: "setValue", name: "Email", value: "a" }),
    );
    expect(api.tables().main).toEqual(main);
  });
});
