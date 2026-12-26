import { describe, expect, it } from "vitest";
import type { DetailChange } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { must } from "@@/test/helpers/must";
import { rejection, seedTables, setup } from "@@/test/helpers/sheets-backend";

const TITLE = "My details";
const start = (details?: Cell[][]) =>
  setup({ ...seedTables(), ...(details ? { details } : {}) });
const table = (): Cell[][] => [
  ["Name", "Value"],
  ["Email", "a@b.test"],
  ["GitHub", "gh"],
];
type Requests = Array<Record<string, unknown>>;
/** The requests of every batchUpdate, in order. */
const sent = (api: ReturnType<typeof start>["api"]): Requests =>
  api.calls
    .filter((c) => c.path.endsWith(":batchUpdate"))
    .flatMap((c) => (c.body as { requests: Requests }).requests);
const kinds = (r: Requests) => r.map((x) => Object.keys(x)[0]);

describe("editDetails on Google Sheets", () => {
  it("a changed value is one text cell and nothing else", async () => {
    const { api, backend } = start(table());
    await backend.editDetails({
      kind: "setValue",
      name: "GitHub",
      value: "=1",
    });
    expect(sent(api)).toEqual([
      {
        updateCells: {
          start: { sheetId: api.sheetId(TITLE), rowIndex: 2, columnIndex: 1 },
          rows: [{ values: [{ userEnteredValue: { stringValue: "=1" } }] }],
          fields: "userEnteredValue",
        },
      },
    ]);
  });

  it("creates a missing tab after the others: styled header, text columns", async () => {
    const { api, backend } = start();
    await backend.editDetails({ kind: "add", name: "Blog", value: "b" });
    expect(api.sheetTitles().at(-1)).toBe(TITLE);
    const { frozenRows, cells } = api.headerStyle(TITLE);
    expect(frozenRows).toBe(1);
    expect(cells.map((c) => c.bold)).toEqual([true, true]);
    expect(api.sheet(TITLE).columnFormats).toEqual({
      0: { type: "TEXT" },
      1: { type: "TEXT" },
    });
  });

  it("fills a blank tab in place, growing a grid that was trimmed", async () => {
    const { api, backend } = start([]);
    Object.assign(api.sheet(TITLE), { rowCount: 2, columnCount: 1 });
    await backend.editDetails({ kind: "add", name: "Blog", value: "b" });
    expect(api.sheetTitles().filter((t) => t === TITLE)).toHaveLength(1);
    expect(api.tables().details?.at(-1)).toEqual(["Blog", "b"]);
    expect(api.headerStyle(TITLE).frozenRows).toBe(1);
  });

  it("adds and restores at the end of a grid without spare rows", async () => {
    const { api, backend } = start(table());
    api.sheet(TITLE).rowCount = 3;
    await backend.editDetails({ kind: "add", name: "Blog", value: "b" });
    const removed = must(
      await backend.editDetails({ kind: "remove", name: "Blog" }),
    );
    expect(api.sheet(TITLE).rowCount).toBe(3);
    await backend.editDetails({ kind: "restore", removed });
    expect(api.tables().details?.at(-1)).toEqual(["Blog", "b"]);
  });

  it("removes the only row under a frozen header", async () => {
    const { api, backend } = start([["Name", "Value"], ["Email"]]);
    Object.assign(api.sheet(TITLE), { rowCount: 2, frozenRows: 1 });
    await backend.editDetails({ kind: "remove", name: "Email" });
    expect(kinds(sent(api))).toEqual(["appendDimension", "deleteDimension"]);
    expect(api.tables().details).toEqual([["Name", "Value"]]);
  });

  it("a removed row comes back with the user's own cells, formulas included", async () => {
    const { api, backend } = start([
      ["Name", "Value", "Length", "Rank", "Note"],
      ["Email", "a@b.test", 8, 1, "=text"],
      ["GitHub", "gh", 2, 2, "x"],
    ]);
    api.sheet(TITLE).formulas["1:2"] = "=LEN(B2)";
    const removed = must(
      await backend.editDetails({ kind: "remove", name: "Email" }),
    );
    expect(removed.formulas).toEqual({ "2": "=LEN(B2)" });
    expect(JSON.parse(JSON.stringify(removed))).toEqual(removed);
    await backend.editDetails({ kind: "restore", removed });
    expect(api.sheet(TITLE).formulas).toEqual({ "1:2": "=LEN(B2)" });
    expect(api.tables().details?.[1]).toEqual([
      "Email",
      "a@b.test",
      null, // computed by Sheets, not by the fake
      1,
      "=text",
    ]);
  });

  it("a value typed in the sheet as a number or a date reads as the text shown", async () => {
    const { api, backend } = start([
      ["Name", "Value", "Note"],
      ["Phone", 48555010199, 5],
      ["Start", 46027, ""],
    ]);
    api.sheet(TITLE).shown["2:1"] = "2026-01-05";
    expect((await backend.load()).schema.details).toEqual([
      { name: "Phone", value: "48555010199" },
      { name: "Start", value: "2026-01-05" },
    ]);
  });

  it("no extra read when every value is text", async () => {
    const { api, backend } = start(table());
    await backend.load();
    expect(
      api.calls.filter((c) => /\/values\/.*details/i.test(c.path)),
    ).toHaveLength(0);
  });

  it("follows the row the name has now, on a fresh read", async () => {
    const { api, backend } = start(table());
    await backend.load();
    api.sheet(TITLE).values.splice(1, 0, ["Phone", "1"]);
    await backend.editDetails({ kind: "setValue", name: "GitHub", value: "z" });
    expect(api.tables().details).toEqual([
      ["Name", "Value"],
      ["Phone", "1"],
      ["Email", "a@b.test"],
      ["GitHub", "z"],
    ]);
  });

  it("a refused change sends no write", async () => {
    const { api, backend } = start(table());
    const change: DetailChange = { kind: "remove", name: "Phone" };
    const e = await rejection(backend.editDetails(change));
    expect(e.code).toBe("RowNotFound");
    expect(sent(api)).toEqual([]);
  });

  it("a tab deleted since the last read is created again", async () => {
    const { api, backend } = start(table());
    await backend.load();
    api.deleteSheet(TITLE);
    await backend.editDetails({ kind: "setValue", name: "Email", value: "x" });
    expect(api.tables().details?.[2]).toEqual(["Email", "x"]);
  });
});
