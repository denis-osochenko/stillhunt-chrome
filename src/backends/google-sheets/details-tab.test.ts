import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import { changeDetails, type DetailsOutcome } from "../ops/detail-ops";
import {
  deleteDetailRowRequest,
  insertDetailRowRequest,
  writeDetailCellsRequest,
  writeOwnCellsRequest,
} from "./detail-requests";
import { detailRequests } from "./details-tab";
import { headerStyleRequests } from "./format-requests";
import type { SheetProperties } from "./mapping";

const ID = 7;
const tabOf = (
  gridProperties?: SheetProperties["gridProperties"],
): SheetProperties => ({
  sheetId: ID,
  title: "My details",
  ...(gridProperties ? { gridProperties } : {}),
});
const stateOf = (gridProperties?: SheetProperties["gridProperties"]) => ({
  tab: tabOf(gridProperties),
  sheetIds: new Set([0, ID]),
});
const append = (
  dimension: "ROWS" | "COLUMNS",
  length: number,
  sheetId = ID,
) => ({
  appendDimension: { sheetId, dimension, length },
});
const WIDE = { rowCount: 1000, columnCount: 26 };

const TABLE = [
  ["Name", "Value"],
  ["GitHub", "one"],
  ["Phone", "two"],
];
const outcome = (...edits: DetailsOutcome["edits"]): DetailsOutcome => ({
  table: [],
  edits,
  seeded: false,
  result: {},
});

describe("detailRequests", () => {
  it("a missing tab starts with addSheet (max sheet id + 1, title My details) and the header style, then one write per row", () => {
    const { requests, structural } = detailRequests(
      { sheetIds: new Set([0, 41, 3]) },
      changeDetails(undefined, { kind: "setValue", name: "Email", value: "a" }),
    );
    expect(requests).toEqual([
      { addSheet: { properties: { sheetId: 42, title: "My details" } } },
      ...headerStyleRequests(42, 2),
      writeDetailCellsRequest(42, 0, 0, ["Name", "Value"]),
      writeDetailCellsRequest(42, 1, 0, ["Full name", ""]),
      writeDetailCellsRequest(42, 2, 0, ["Email", "a"]),
      writeDetailCellsRequest(42, 3, 0, ["Phone", ""]),
      writeDetailCellsRequest(42, 4, 0, ["LinkedIn", ""]),
      writeDetailCellsRequest(42, 5, 0, ["GitHub", ""]),
      writeDetailCellsRequest(42, 6, 0, ["Website", ""]),
    ]);
    expect(structural).toBe(true);
  });

  it("a blank existing tab gets the header style and no addSheet", () => {
    const { requests, structural } = detailRequests(
      stateOf(WIDE),
      changeDetails([[""]], { kind: "remove", name: "Email" }),
    );
    expect(requests.slice(0, 3)).toEqual([
      ...headerStyleRequests(ID, 2),
      writeDetailCellsRequest(ID, 0, 0, ["Name", "Value"]),
    ]);
    expect(requests).toHaveLength(2 + 6);
    expect(JSON.stringify(requests)).not.toContain("addSheet");
    expect(structural).toBe(false);
  });

  it("a blank tab with a tiny grid grows before its header is styled and frozen", () => {
    const { requests, structural } = detailRequests(
      stateOf({ rowCount: 1, columnCount: 1 }),
      changeDetails([], { kind: "setValue", name: "Email", value: "a" }),
    );
    expect(requests.slice(0, 4)).toEqual([
      append("ROWS", 6),
      append("COLUMNS", 1),
      ...headerStyleRequests(ID, 2),
    ]);
    expect(requests).toHaveLength(4 + 7);
    expect(structural).toBe(true);
  });

  it("puts appendDimension in front of a write outside a small grid", () => {
    expect(
      detailRequests(
        stateOf({ rowCount: 3, columnCount: 2 }),
        changeDetails(TABLE, { kind: "add", name: "Blog", value: "x" }),
      ).requests,
    ).toEqual([
      append("ROWS", 1),
      writeDetailCellsRequest(ID, 3, 0, ["Blog", "x"]),
    ]);
    // A value next to a one-column grid.
    expect(
      detailRequests(
        stateOf({ rowCount: 3, columnCount: 1 }),
        changeDetails([["Name"], ["GitHub"]], {
          kind: "setValue",
          name: "GitHub",
          value: "x",
        }),
      ).requests,
    ).toEqual([append("COLUMNS", 1), writeDetailCellsRequest(ID, 1, 1, ["x"])]);
  });

  it("puts appendDimension in front of an insert at or past the end of the grid", () => {
    const at = (row: number) =>
      detailRequests(
        stateOf({ rowCount: 3, columnCount: 2 }),
        outcome(
          { type: "insertRow", row },
          { type: "write", row, column: 0, values: ["Blog", "x"] },
        ),
      ).requests;
    const rest = (row: number) => [
      insertDetailRowRequest(ID, row),
      writeDetailCellsRequest(ID, row, 0, ["Blog", "x"]),
    ];
    expect(at(2)).toEqual(rest(2)); // the insert itself makes the room
    expect(at(3)).toEqual([append("ROWS", 1), ...rest(3)]);
    expect(at(6)).toEqual([append("ROWS", 4), ...rest(6)]);
  });

  it("widens the grid for the extra cells of a restored row, also in a tab it adds", () => {
    const extra = Array.from({ length: 30 }, (_, i) => ({ value: `x${i}` }));
    const change = {
      kind: "restore",
      name: "Blog",
      value: "v",
      row: 2,
      after: null,
      extra,
    } as const;
    expect(
      detailRequests(stateOf(WIDE), changeDetails(TABLE, change)).requests,
    ).toEqual([
      insertDetailRowRequest(ID, 1),
      writeDetailCellsRequest(ID, 1, 0, ["Blog", "v"]),
      append("COLUMNS", 6),
      writeOwnCellsRequest(ID, 1, 2, extra),
    ]);
    const added = detailRequests(
      { sheetIds: new Set([0]) },
      changeDetails(undefined, change),
    ).requests;
    expect(must(added[0])).toHaveProperty("addSheet");
    expect(added).toContainEqual(append("COLUMNS", 6, 1));
    expect(added).toContainEqual(writeOwnCellsRequest(1, 1, 2, extra));
  });

  it("a row restored below blank rows into a missing tab sends nothing for the blank ones", () => {
    const { requests } = detailRequests(
      { sheetIds: new Set([0]) },
      changeDetails(undefined, {
        kind: "restore",
        name: "Blog",
        value: "v",
        row: 10,
        after: "Website",
      }),
    );
    // addSheet, two for the header style, seven predefined rows, the restored one.
    expect(requests).toHaveLength(1 + 2 + 7 + 1);
    expect(requests.at(-1)).toEqual(
      writeDetailCellsRequest(1, 9, 0, ["Blog", "v"]),
    );
  });

  it("puts a row append in front of a delete that would leave only frozen rows", () => {
    const remove = (rowCount: number, frozenRowCount?: number) =>
      detailRequests(
        stateOf({
          rowCount,
          columnCount: 2,
          ...(frozenRowCount === undefined ? {} : { frozenRowCount }),
        }),
        outcome({ type: "deleteRow", row: 1 }),
      ).requests;
    const del = deleteDetailRowRequest(ID, 1);
    expect(remove(2, 1)).toEqual([append("ROWS", 1), del]);
    expect(remove(3, 2)).toEqual([append("ROWS", 1), del]);
    expect(remove(3, 1)).toEqual([del]);
    expect(remove(2)).toEqual([del]); // nothing frozen: the header row stays
  });

  it("counts the rows through the edits", () => {
    expect(
      detailRequests(
        stateOf({ rowCount: 3, columnCount: 2, frozenRowCount: 1 }),
        outcome(
          { type: "deleteRow", row: 2 },
          { type: "write", row: 2, column: 0, values: ["a"] },
          { type: "insertRow", row: 1 },
          { type: "write", row: 3, column: 0, values: ["b"] },
        ),
      ).requests,
    ).toEqual([
      deleteDetailRowRequest(ID, 2),
      append("ROWS", 1),
      writeDetailCellsRequest(ID, 2, 0, ["a"]),
      insertDetailRowRequest(ID, 1),
      writeDetailCellsRequest(ID, 3, 0, ["b"]),
    ]);
  });

  it("an unknown grid gets no append", () => {
    expect(
      detailRequests(
        stateOf(),
        changeDetails(TABLE, { kind: "add", name: "Blog", value: "x" }),
      ).requests,
    ).toEqual([writeDetailCellsRequest(ID, 3, 0, ["Blog", "x"])]);
  });

  it("structural is true for addSheet, insert, delete and append, and false for a cell write", () => {
    const structural = (
      edit: DetailsOutcome["edits"][number],
      grid = WIDE,
    ): boolean => detailRequests(stateOf(grid), outcome(edit)).structural;
    const write: DetailsOutcome["edits"][number] = {
      type: "write",
      row: 5,
      column: 0,
      values: ["a"],
    };
    expect(
      detailRequests({ sheetIds: new Set([0]) }, outcome(write)).structural,
    ).toBe(true);
    expect(structural({ type: "insertRow", row: 1 })).toBe(true);
    expect(structural({ type: "deleteRow", row: 1 })).toBe(true);
    expect(structural(write, { rowCount: 5, columnCount: 26 })).toBe(true);
    expect(structural(write)).toBe(false);
  });

  it("no edits give no requests, also for a missing tab", () => {
    const none = { requests: [], structural: false };
    expect(detailRequests(stateOf(WIDE), outcome())).toEqual(none);
    expect(detailRequests({ sheetIds: new Set([0]) }, outcome())).toEqual(none);
  });
});
