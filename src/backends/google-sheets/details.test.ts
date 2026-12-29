import { afterEach, describe, expect, it, vi } from "vitest";
import { keeping, restoreOf } from "@@/test/contracts/backend/details";
import { normTable } from "@@/test/contracts/backend/harness";
import { must } from "@@/test/helpers/must";
import { rejection, seedTables, setup } from "@@/test/helpers/sheets-backend";
import type { DetailOp } from "../ops/detail-ops";
import type { Cell } from "@/tracker/parse";
import { createSheetsTracker, SheetsBackend } from "./backend";

afterEach(() => {
  vi.restoreAllMocks();
});

const TEXT = { type: "TEXT" };
const HEAD = ["Name", "Value"];
const withDetails = (details?: Cell[][]) =>
  setup({ ...seedTables(), ...(details ? { details } : {}) });
type Setup = ReturnType<typeof setup>;

const setValue = (name: string, text: string): DetailOp => ({
  type: "editDetail",
  name,
  field: "value",
  text,
});
const add = (name: string, value: string): DetailOp => ({
  type: "addDetail",
  name,
  value,
});
const remove = (name: string): DetailOp => ({
  type: "removeDetail",
  name,
  token: "t",
});

const batches = ({ api }: Setup, from = 0): object[][] =>
  api.calls
    .slice(from)
    .filter((c) => c.path.endsWith(":batchUpdate"))
    .map((c) => (c.body as { requests: object[] }).requests);
const tab = ({ api }: Setup) => api.sheet("My details");

describe("reading the tab", () => {
  it("takes what the sheet shows, not the raw number or date", async () => {
    const h = withDetails([HEAD, ["Phone", 48555010199], ["Birthday", 46083]]);
    tab(h).shown["1:1"] = "+48 555 010 199";
    tab(h).shown["2:1"] = "2 Mar 2026";
    expect((await h.backend.load()).details).toEqual([
      { name: "Phone", value: "+48 555 010 199" },
      { name: "Birthday", value: "2 Mar 2026" },
    ]);
  });

  it("sees a tab added by hand on the next load, under any spelling of its title", async () => {
    const h = withDetails();
    await h.backend.load();
    const other = h.api.sheet("Settings");
    other.title = " my DETAILS";
    other.values = [HEAD, ["Fax", "1"]];
    expect((await h.backend.load()).details).toEqual([
      { name: "Fax", value: "1" },
    ]);
  });

  it("fails the load when the tab cannot be read, instead of showing it as empty", async () => {
    const h = withDetails([HEAD, ["Fax", "1"]]);
    h.api.failOn("/values/" + encodeURIComponent("'My details'"), 403);
    expect((await rejection(h.backend.load())).code).toBe("Forbidden");
  });

  it("reads again without the tab when it was deleted since the last load", async () => {
    const h = withDetails([HEAD, ["Fax", "1"]]);
    await h.backend.load();
    h.api.deleteSheet("My details");
    expect((await h.backend.load()).details).toHaveLength(6);
  });
});

describe("writing", () => {
  it("sends one cell for an edit, as a string in a plain-text cell", async () => {
    const h = withDetails([HEAD, ["Phone", 7]]);
    await h.backend.changeDetails(setValue("Phone", "=1+1"));
    expect(batches(h)).toEqual([
      [
        {
          updateCells: {
            start: { sheetId: 1005, rowIndex: 1, columnIndex: 1 },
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
          },
        },
      ],
    ]);
    expect(tab(h).formulas).toEqual({});
  });

  it("leaves the format of a changed name", async () => {
    const h = withDetails([HEAD, ["Phone", "7"]]);
    await h.backend.changeDetails({
      type: "editDetail",
      name: "Phone",
      field: "name",
      text: "007",
    });
    expect(batches(h)).toEqual([
      [
        {
          updateCells: {
            start: { sheetId: 1005, rowIndex: 1, columnIndex: 0 },
            rows: [{ values: [{ userEnteredValue: { stringValue: "007" } }] }],
            fields: "userEnteredValue",
          },
        },
      ],
    ]);
  });

  it("creates the tab with header style, frozen row and text cells in one batch", async () => {
    const h = withDetails();
    await h.backend.changeDetails(setValue("Phone", "+48"));
    expect(batches(h)).toHaveLength(2);
    expect(h.api.headerStyle("My details")).toMatchObject({
      frozenRows: 1,
      cells: [{ bold: true }, { bold: true }],
    });
    expect(tab(h).values[3]).toEqual(["Phone", "+48"]);
    expect(tab(h).formats[3]?.[1]).toEqual(TEXT);
    expect(tab(h).columnFormats[1]).toEqual(TEXT);
  });

  it("keeps the change when only the column format is refused", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const h = withDetails();
    const post = h.client.post.bind(h.client);
    let posts = 0;
    h.client.post = ((path: string, body: unknown) => {
      if (++posts === 2) h.api.failNext(500);
      return post(path, body);
    }) as typeof h.client.post;
    await h.backend.changeDetails(setValue("Phone", "+48"));
    expect(tab(h).values[3]).toEqual(["Phone", "+48"]);
  });

  it("creates nothing when the batch fails, and one tab when it is tried again", async () => {
    const h = withDetails();
    h.api.failOn(":batchUpdate", 500);
    expect(
      (await rejection(h.backend.changeDetails(add("Fax", "1")))).code,
    ).toBe("Offline");
    expect(h.api.sheetTitles()).not.toContain("My details");
    await h.backend.changeDetails(add("Fax", "1"));
    expect(h.api.sheetTitles().filter((t) => t === "My details")).toHaveLength(
      1,
    );
    expect(tab(h).values).toHaveLength(8);
  });

  it("grows a blank tab that is too small", async () => {
    const h = withDetails([]);
    tab(h).rowCount = 3;
    tab(h).columnCount = 1;
    await h.backend.changeDetails(setValue("Website", "x"));
    expect(tab(h).values[6]).toEqual(["Website", "x"]);
  });

  it("adds below the last row of a full grid", async () => {
    const h = withDetails([HEAD, ["A", "1"]]);
    tab(h).rowCount = 2;
    await h.backend.changeDetails(add("B", "007"));
    expect(tab(h).values).toEqual([HEAD, ["A", "1"], ["B", "007"]]);
    expect(tab(h).formats[2]?.[1]).toEqual(TEXT);
  });

  it("adds without touching the columns between and beside Name and Value", async () => {
    const h = withDetails([["Name", "Note", "Value"]]);
    await h.backend.changeDetails(add("B", "2"));
    const written = batches(h)
      .flat()
      .map(
        (r) =>
          (r as { updateCells: { start: { columnIndex: number } } }).updateCells
            .start.columnIndex,
      );
    expect(written).toEqual([0, 2]);
  });
});

describe("removing and putting back", () => {
  it("keeps formulas, formats, notes and extra columns of the row", async () => {
    const h = withDetails([
      ["Name", "Value", "Checked", "Next"],
      ["A", "1", true, 3],
      ["B", "2", false, 4],
      ["C", "3", true, 5],
    ]);
    const t = tab(h);
    t.formulas["2:3"] = "=1+3";
    t.formats[2] = [undefined, TEXT, undefined, { type: "NUMBER" }];
    t.extras["2:1"] = {
      note: "private",
      textFormatRuns: [{ startIndex: 0, format: { bold: true } }],
    };
    t.extras["2:2"] = {
      dataValidation: { condition: { type: "BOOLEAN" } },
      userEnteredFormat: { backgroundColor: { red: 1 } },
    };
    t.formulas["3:3"] = "=1+4";
    const before = structuredClone({
      values: normTable(t.values),
      formulas: t.formulas,
      extras: t.extras,
      formats: t.formats[2],
      rowCount: t.rowCount,
    });
    const ctx = keeping();
    await h.backend.changeDetails(remove("B"), ctx);
    expect(tab(h).formulas).toEqual({ "2:3": "=1+4" });
    expect(tab(h).rowCount).toBe(before.rowCount - 1);
    // Undo comes after a trip through storage.
    await h.backend.changeDetails(
      restoreOf(JSON.parse(JSON.stringify(must(ctx.rows[0]))) as never),
    );
    const after = tab(h);
    expect(normTable(after.values).map((r) => r.slice(0, 3))).toEqual(
      before.values.map((r) => r.slice(0, 3)),
    );
    expect(after.formulas).toEqual(before.formulas);
    expect(after.extras).toEqual(before.extras);
    expect(after.formats[2]).toEqual(before.formats);
    expect(after.rowCount).toBe(before.rowCount);
  });

  it("does not take over the format of the row above", async () => {
    const h = withDetails([HEAD, ["A", "1"], ["B", "2"]]);
    tab(h).formats[1] = [{ type: "DATE" }, { type: "DATE" }];
    const ctx = keeping();
    await h.backend.changeDetails(remove("B"), ctx);
    await h.backend.changeDetails(restoreOf(ctx.rows[0]));
    expect(tab(h).formats[2]).toEqual([undefined, undefined]);
  });

  it("removes the last row that is not frozen, and puts it back at the end of the grid", async () => {
    const h = withDetails([HEAD, ["A", "1"], ["B", "2"]]);
    tab(h).rowCount = 3;
    tab(h).frozenRows = 1;
    const a = keeping();
    const b = keeping();
    await h.backend.changeDetails(remove("B"), b);
    await h.backend.changeDetails(restoreOf(b.rows[0]));
    expect(tab(h).values).toEqual([HEAD, ["A", "1"], ["B", "2"]]);
    await h.backend.changeDetails(remove("A"), a);
    await h.backend.changeDetails(remove("B"));
    expect(normTable(tab(h).values)).toEqual([HEAD]);
    await h.backend.changeDetails(restoreOf(a.rows[0]));
    expect(normTable(tab(h).values)).toEqual([HEAD, ["A", "1"]]);
  });

  it("puts name, value and extras under their headers when a column was added", async () => {
    const h = withDetails([
      ["Name", "Value", "Note"],
      ["A", "1", "x"],
    ]);
    const ctx = keeping();
    await h.backend.changeDetails(remove("A"), ctx);
    tab(h).values = [["New", "Name", "Value", "Note"]];
    await h.backend.changeDetails(restoreOf(ctx.rows[0]));
    expect(normTable(tab(h).values)[1]).toEqual(["", "A", "1", "x"]);
  });

  it("falls back to the shown text for what the row read did not hold", async () => {
    const h = withDetails([HEAD, ["A", "007"]]);
    const ctx = keeping();
    await h.backend.changeDetails(remove("A"), ctx);
    await h.backend.changeDetails(
      restoreOf({ ...must(ctx.rows[0]), cells: [] }),
    );
    expect(tab(h).values).toEqual([HEAD, ["A", "007"]]);
    expect(tab(h).formats[1]?.[1]).toEqual(TEXT);
  });

  it("reads a wide tab to its last column", async () => {
    const h = withDetails([HEAD, ["A", "1"]]);
    tab(h).columnCount = 30;
    await h.backend.changeDetails(remove("A"));
    const get = h.api.calls.find((c) => c.query.ranges?.[0]?.includes("!A2"));
    expect(get?.query.ranges).toEqual(["'My details'!A2:AD2"]);
  });
});

describe("a new tracker", () => {
  it("has the tab with the predefined names and plain-text values", async () => {
    const { api, client } = setup();
    const { spreadsheetId } = await createSheetsTracker(client, {
      title: "Jobs",
      statusMode: "single",
    });
    const sheet = api.sheet("My details", spreadsheetId);
    expect(normTable(sheet.values)).toEqual([
      HEAD,
      ["Full name"],
      ["Email"],
      ["Phone"],
      ["LinkedIn"],
      ["GitHub"],
      ["Website"],
    ]);
    expect(sheet.frozenRows).toBe(1);
    expect(sheet.columnFormats[1]).toEqual(TEXT);
    expect(sheet.formats.slice(1).every((r) => r[1] !== undefined)).toBe(true);
    const backend = new SheetsBackend(client, spreadsheetId);
    expect((await backend.load()).details).toHaveLength(6);
  });
});
