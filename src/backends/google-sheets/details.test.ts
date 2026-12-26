import { describe, expect, it } from "vitest";
import { PREDEFINED_DETAILS } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { normTable } from "@@/test/contracts/backend/harness";
import {
  clientFor,
  rejection,
  seedTables,
  setup,
} from "@@/test/helpers/sheets-backend";
import { createFakeSheetsApi } from "@@/test/fakes/sheets/api";
import { createSheetsTracker, SheetsBackend } from "./backend";
import { must } from "@@/test/helpers/must";

const TITLE = "My details";
const seeded = (details?: Cell[][]) =>
  setup({ ...seedTables(), ...(details ? { details } : {}) });

type Api = ReturnType<typeof seeded>["api"];
const stored = (api: Api) => normTable(api.tables().details);
const writes = (api: Api, from = 0) =>
  api.calls
    .slice(from)
    .filter((c) => c.path.endsWith(":batchUpdate"))
    .map((c) => (c.body as { requests: Record<string, unknown>[] }).requests);
const kinds = (requests: Record<string, unknown>[] | undefined) =>
  (requests ?? []).map((r) => Object.keys(r)[0]);

const TABLE: Cell[][] = [
  ["Name", "Value", "Mine"],
  ["Phone", "1", "work"],
  ["GitHub", "g", "note"],
];

describe("Sheets My details: reading", () => {
  it("reads the tab with the load's one batchGet", async () => {
    const { api, backend } = seeded(TABLE);
    await backend.load();
    const before = api.calls.length;
    const loaded = await backend.load();
    expect(loaded.details).toEqual([
      { name: "Phone", value: "1" },
      { name: "GitHub", value: "g" },
    ]);
    const calls = api.calls.slice(before);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.query.ranges).toContain(`'${TITLE}'`);
  });

  it("finds a tab added after the sheet was first read", async () => {
    const { api, backend } = seeded();
    expect((await backend.load()).details).toBeNull();
    // Another computer's first change creates the tab.
    const other = new SheetsBackend(
      clientFor(api.fetch).client,
      api.spreadsheetId,
      { formatOnLoad: false },
    );
    await other.changeDetail({ kind: "value", name: "Email", value: "a@b.c" });
    expect((await backend.load()).details).toContainEqual({
      name: "Email",
      value: "a@b.c",
    });
  });

  it("shows a hand-typed number as the sheet displays it", async () => {
    const { api, backend } = seeded([
      ["Name", "Value"],
      ["Phone", 48555],
      ["Flag", true],
    ]);
    api.setShown(1, 1, "+48 555", undefined, TITLE);
    expect((await backend.load()).details).toEqual([
      { name: "Phone", value: "+48 555" },
      { name: "Flag", value: "TRUE" },
    ]);
  });
});

describe("Sheets My details: writing", () => {
  it("a new tracker has the tab with the predefined names, values as text", async () => {
    const api = createFakeSheetsApi(seedTables());
    const { client } = clientFor(api.fetch);
    const { spreadsheetId } = await createSheetsTracker(client, {
      title: "New",
      statusMode: "single",
    });
    const create = api.calls.find((c) => c.path === "spreadsheets");
    const tab = (
      create?.body as {
        sheets: { properties: { title: string }; data: object[] }[];
      }
    ).sheets.find((s) => s.properties.title === TITLE);
    expect(JSON.stringify(tab?.data)).toContain('"type":"TEXT"');
    expect(normTable(api.tables(spreadsheetId).details)).toEqual([
      ["Name", "Value"],
      ...PREDEFINED_DETAILS.map((name) => [name]),
    ]);
  });

  it("writes one text cell for a change", async () => {
    const { api, backend } = seeded(TABLE);
    await backend.changeDetail({
      kind: "value",
      name: "GitHub",
      value: "=HYPERLINK(1)",
    });
    expect(writes(api)).toHaveLength(1);
    const [requests] = writes(api);
    expect(requests).toEqual([
      {
        updateCells: {
          start: { sheetId: api.sheetId(TITLE), rowIndex: 2, columnIndex: 1 },
          rows: [
            {
              values: [
                {
                  userEnteredValue: { stringValue: "=HYPERLINK(1)" },
                  userEnteredFormat: { numberFormat: { type: "TEXT" } },
                },
              ],
            },
          ],
          fields: "userEnteredValue,userEnteredFormat.numberFormat",
        },
      },
    ]);
  });

  it("creates and styles the tab in the same request as the first change", async () => {
    const { api, backend } = seeded();
    await backend.changeDetail({ kind: "value", name: "Phone", value: "1" });
    expect(writes(api)).toHaveLength(1);
    expect(kinds(writes(api)[0])).toContain("addSheet");
    expect(api.sheetTitles()).toContain(TITLE);
    const style = api.headerStyle(TITLE);
    expect(style.frozenRows).toBe(1);
    expect(style.cells[0]?.bold).toBe(true);
  });

  it("fills a blank tab instead of adding a second one", async () => {
    const { api, backend } = seeded([[""]]);
    await backend.changeDetail({ kind: "value", name: "Phone", value: "1" });
    expect(kinds(writes(api)[0])).not.toContain("addSheet");
    expect(stored(api)[3]).toEqual(["Phone", "1"]);
  });

  it("removes and restores formulas, and widens nothing else", async () => {
    const { api, backend } = seeded(TABLE);
    api.setFormula(1, 2, '="wo"&"rk"', undefined, TITLE);
    const removed = await backend.changeDetail({
      kind: "remove",
      name: "Phone",
    });
    expect(removed).toMatchObject({ index: 1, after: "" });
    await backend.changeDetail({
      kind: "restore",
      detail: { name: "Phone", value: "1" },
      position: 0,
      ...must(removed),
    });
    // The fake computes nothing: a restored formula reads as its own text.
    const expected = normTable(TABLE);
    expected[1] = ["Phone", "1", '="wo"&"rk"'];
    expect(stored(api)).toEqual(expected);
    const restore = writes(api)[1] ?? [];
    expect(JSON.stringify(restore)).toContain(
      '"formulaValue":"=\\"wo\\"&\\"rk\\""',
    );
  });

  it("adds past the last grid row and removes the only row of the grid", async () => {
    const { api, backend } = seeded([["Name", "Value"]]);
    const names = () => stored(api).slice(1);
    await backend.changeDetail({
      kind: "add",
      detail: { name: "A", value: "" },
    });
    expect(names()).toEqual([["A"]]);
    await backend.changeDetail({ kind: "remove", name: "A" });
    expect(names()).toEqual([]);
    await backend.changeDetail({
      kind: "add",
      detail: { name: "B", value: "2" },
    });
    expect(names()).toEqual([["B", "2"]]);
  });

  it("writes nothing on a view-only sheet", async () => {
    const { api, backend } = seeded(TABLE);
    await backend.load();
    api.failOn(":batchUpdate", 403);
    const e = await rejection(
      backend.changeDetail({ kind: "remove", name: "Phone" }),
    );
    expect(e.code).toBe("Forbidden");
    expect(stored(api)).toEqual(normTable(TABLE));
  });

  /** A backend whose requests `answer` may replace with its own reply. */
  const through = (
    api: Api,
    answer: (url: string, real: () => Promise<Response>) => Promise<Response>,
  ) =>
    new SheetsBackend(
      clientFor((input, init) =>
        answer(String(input instanceof Request ? input.url : input), () =>
          api.fetch(input, init),
        ),
      ).client,
      api.spreadsheetId,
      { formatOnLoad: false },
    );
  const unavailable = () => new Response("{}", { status: 503 });

  it("says of a lost write reply, and only of that, that it may be written", async () => {
    const { api } = seeded(TABLE);
    const lostReply = through(api, async (url, real) => {
      const reply = await real();
      return url.endsWith(":batchUpdate") ? unavailable() : reply;
    });
    const written = await rejection(
      lostReply.changeDetail({ kind: "remove", name: "Phone" }),
    );
    expect(written).toMatchObject({ code: "Offline", maybeWritten: true });
    expect(stored(api)).toHaveLength(TABLE.length - 1);
    const noRead = through(api, async () => unavailable());
    const unread = await rejection(
      noRead.changeDetail({ kind: "remove", name: "GitHub" }),
    );
    expect(unread.code).toBe("Offline");
    expect(unread).not.toHaveProperty("maybeWritten");
  });

  it("fills a blank tab whose rows were deleted by hand", async () => {
    const { api, backend } = seeded([["", ""]]);
    await api.fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${api.spreadsheetId}:batchUpdate`,
      {
        method: "POST",
        headers: { Authorization: "Bearer tok" },
        body: JSON.stringify({
          requests: [
            {
              deleteDimension: {
                range: {
                  sheetId: api.sheetId(TITLE),
                  dimension: "ROWS",
                  startIndex: 1,
                  endIndex: 1000,
                },
              },
            },
          ],
        }),
      },
    );
    await backend.changeDetail({ kind: "value", name: "Phone", value: "1" });
    expect(stored(api)).toHaveLength(PREDEFINED_DETAILS.length + 1);
    expect((await backend.load()).details).toContainEqual({
      name: "Phone",
      value: "1",
    });
  });

  it("gives a spilled formula result back to its formula, not as a constant", async () => {
    const { api } = seeded(TABLE);
    let asked = "";
    // The fake computes nothing: its row read is answered as Google reports a spilled cell.
    const backend = through(api, async (url, real) => {
      const reply = await real();
      if (!url.includes("userEnteredValue")) return reply;
      asked = decodeURIComponent(url);
      const body = (await reply.json()) as {
        sheets: { data: { rowData: { values: object[] }[] }[] }[];
      };
      const values = must(body.sheets[0]?.data[0]?.rowData[0]).values;
      values[2] = { effectiveValue: { numberValue: 1 } };
      return Response.json(body);
    });
    const removed = await backend.changeDetail({
      kind: "remove",
      name: "GitHub",
    });
    expect(asked).toContain("effectiveValue");
    expect(removed?.cells[2]).toEqual({});
  });
});
