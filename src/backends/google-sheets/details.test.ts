/** What the contract suite cannot see: the requests, grid limits, exact cells and shown text (my-details HLD §4). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { TrackerError } from "@/errors";
import type { Cell } from "@/tracker/parse";
import { removeDetail, undoRemoval } from "@@/test/helpers/details";
import {
  HEADER,
  rejection,
  seedTables,
  setup,
} from "@@/test/helpers/sheets-backend";

const TITLE = "My details";
const EDITED: Cell[][] = [
  ["Name", "Value", "Notes", "Since"],
  ["Email", "a@b.c", "work", ""],
  ["GitHub", "gh", "=mine", 46000],
  ["Phone", ""],
];

const withTab = (details?: Cell[][]) =>
  setup({ ...seedTables(), ...(details ? { details } : {}) });

type Api = ReturnType<typeof setup>["api"];
/** The requests of the writes since `from` calls. */
const writes = (api: Api, from = 0): Array<Record<string, unknown>> =>
  api.calls
    .slice(from)
    .filter((c) => c.path.endsWith(":batchUpdate"))
    .flatMap(
      (c) => (c.body as { requests: Record<string, unknown>[] }).requests,
    );
const kinds = (api: Api, from = 0) =>
  writes(api, from).map((r) => Object.keys(r)[0]);

afterEach(() => vi.restoreAllMocks());

describe("requests", () => {
  it("a value is one updateCells of one text cell", async () => {
    const { api, backend } = withTab(EDITED);
    await backend.changeDetails({
      kind: "setValue",
      name: "Phone",
      value: "+48",
    });
    expect(writes(api)).toEqual([
      {
        updateCells: {
          start: { sheetId: 1005, rowIndex: 3, columnIndex: 1 },
          rows: [{ values: [{ userEnteredValue: { stringValue: "+48" } }] }],
          fields: "userEnteredValue",
        },
      },
    ]);
  });

  it("the new tab gets a header style and plain-text columns", async () => {
    const { api, backend } = withTab();
    await backend.changeDetails({ kind: "add", name: "Site", value: "s" });
    expect(api.sheetTitles()).toContain(TITLE);
    expect(api.headerStyle(TITLE)).toMatchObject({
      frozenRows: 1,
      cells: [{ bold: true }, { bold: true }],
    });
    expect(api.sheet(TITLE).columnFormats).toEqual([
      { type: "TEXT" },
      { type: "TEXT" },
    ]);
  });

  it("a load writes nothing, with the tab missing, blank or filled", async () => {
    for (const t of [undefined, [["", ""]], EDITED]) {
      const { api, backend } = withTab(t);
      await backend.load();
      expect(kinds(api)).toEqual([]);
    }
  });
});

describe("small grids", () => {
  const shrink = (api: Api, rows: number, columns = 26) => {
    const s = api.sheet(TITLE);
    s.rowCount = rows;
    s.columnCount = columns;
  };

  it("grows a full grid for a new row, and a blank tab for the predefined names", async () => {
    const full = withTab(EDITED);
    shrink(full.api, 4);
    await full.backend.changeDetails({ kind: "add", name: "S", value: "s" });
    expect(full.api.tables().details?.[4]).toEqual(["S", "s"]);

    const blank = withTab([["", ""]]);
    shrink(blank.api, 1, 1);
    await blank.backend.changeDetails({ kind: "add", name: "S", value: "s" });
    expect(blank.api.tables().details).toHaveLength(8);
  });

  it("adds the Value column to a tab of one column", async () => {
    const { api, backend } = withTab([["Name"], ["A"]]);
    shrink(api, 2, 1);
    await backend.changeDetails({ kind: "setValue", name: "A", value: "1" });
    expect(api.tables().details?.[1]).toEqual(["A", "1"]);
  });

  it("removes the only row below a frozen header, and puts it back at the end of the grid", async () => {
    const { api, backend } = withTab([
      ["Name", "Value"],
      ["A", "1"],
    ]);
    shrink(api, 2);
    api.sheet(TITLE).frozenRows = 1;
    const removed = await removeDetail(backend, "A");
    expect(api.tables().details).toEqual([["Name", "Value"]]);
    api.sheet(TITLE).rowCount = 1;
    await undoRemoval(backend, removed);
    expect(api.tables().details?.[1]).toEqual(["A", "1"]);
  });
});

describe("undo gives back the exact cells", () => {
  it("formulas, formats, fills and notes of the user's own columns", async () => {
    const { api, backend } = withTab(EDITED);
    const sheet = api.sheet(TITLE);
    sheet.formulas["2:2"] = "=LOWER(A3)";
    sheet.formats[2] = [];
    sheet.formats[2][3] = { type: "DATE" };
    sheet.fills[2] = [undefined, "#FF0000"];
    sheet.kept["2:1"] = { note: "main account" };
    const before = structuredClone(sheet);

    const removed = await removeDetail(backend, "GitHub");
    expect(api.sheet(TITLE).formulas).toEqual({});
    await undoRemoval(backend, removed);

    const after = api.sheet(TITLE);
    expect(after.formulas).toEqual(before.formulas);
    expect(after.formats[2]?.[3]).toEqual({ type: "DATE" });
    expect(after.fills[2]?.[1]).toBe("#FF0000");
    expect(after.kept["2:1"]).toEqual({ note: "main account" });
    expect(after.values[2]?.[3]).toBe(46000);
    expect(after.values[2]?.[1]).toBe("gh");
  });

  it("falls back to the plain cells when the exact read is refused", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { api, backend, client } = withTab(EDITED);
    const get = client.get.bind(client);
    vi.spyOn(client, "get").mockImplementation((path, query) =>
      String(query?.["fields"]).includes("userEnteredValue")
        ? Promise.reject(new TrackerError("Unknown", "Bad field"))
        : get(path, query),
    );
    const removed = await removeDetail(backend, "GitHub");
    await undoRemoval(backend, removed);
    expect(api.tables().details?.[2]).toEqual(EDITED[2]);
  });

  it("looks again when rows moved between the two reads", async () => {
    const { api, backend, client } = withTab(EDITED);
    const get = client.get.bind(client);
    let moved = false;
    vi.spyOn(client, "get").mockImplementation((path, query) => {
      if (!moved && String(query?.["ranges"]).endsWith("!3:3")) {
        moved = true;
        api.sheet(TITLE).values.splice(1, 0, ["New", "n"]);
      }
      return get(path, query);
    });
    await backend.changeDetails({ kind: "remove", name: "GitHub" });
    expect(api.tables().details?.map((r) => r[0])).toEqual([
      "Name",
      "New",
      "Email",
      "Phone",
    ]);
  });
});

describe("names and values that are not text", () => {
  const typed: Cell[][] = [
    ["Name", "Value"],
    ["Birthday", 46000],
    [2026, 48555010199],
    ["Remote", true],
  ];
  const show = (api: Api) => {
    api.sheet(TITLE).shown["1:1"] = "09/12/2025";
  };

  it("read as the sheet shows them", async () => {
    const { api, backend } = withTab(typed);
    show(api);
    expect((await backend.load()).details).toEqual([
      { name: "Birthday", value: "09/12/2025" },
      { name: "2026", value: "48555010199" },
      { name: "Remote", value: "TRUE" },
    ]);
  });

  it("cost no request when all is text", async () => {
    const { api, backend } = withTab(EDITED);
    await backend.load();
    expect(api.calls.filter((c) => /values\/.*details/i.test(c.path))).toEqual(
      [],
    );
  });

  it("fail the read when the shown text cannot be read", async () => {
    const { api, backend } = withTab(typed);
    api.failOn(encodeURIComponent(`'${TITLE}'`), 403);
    expect((await rejection(backend.load())).code).toBe("Forbidden");
  });

  it("come back as they were after Undo", async () => {
    const { api, backend } = withTab(typed);
    show(api);
    const removed = await removeDetail(backend, "Birthday");
    expect(removed.value).toBe("09/12/2025");
    await undoRemoval(backend, removed);
    expect(api.tables().details?.[1]).toEqual(["Birthday", 46000]);
  });
});

it("a deleted and recreated tab is found under its new id", async () => {
  const { api, backend } = withTab(EDITED);
  await backend.load();
  api.recreateSheet(TITLE);
  await backend.changeDetails({ kind: "setValue", name: "Phone", value: "1" });
  expect(api.tables().details?.[3]).toEqual(["Phone", "1"]);
});

it("jobs kept in a tab called My details are never touched", async () => {
  const { api, backend } = setup(
    { main: [HEADER, ["Acme", "Engineer"]] },
    { mainTitle: TITLE },
  );
  const before = structuredClone(api.tables().main);
  expect((await backend.load()).details).toHaveLength(6);
  const e = await rejection(
    backend.changeDetails({ kind: "setValue", name: "Phone", value: "1" }),
  );
  expect(e.code).toBe("SchemaInvalid");
  expect(api.tables().main).toEqual(before);
});
