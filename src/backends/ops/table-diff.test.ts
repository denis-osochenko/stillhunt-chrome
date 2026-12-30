import { describe, expect, it } from "vitest";
import { tableDiff } from "./table-diff";

describe("tableDiff", () => {
  it("lists only cells whose trimmed text differs", () => {
    expect(
      tableDiff(
        [
          ["a", " b "],
          [1, null],
        ],
        [
          ["a", "b"],
          ["1", "x"],
          ["new", ""],
        ],
      ),
    ).toEqual([
      { rowIndex: 1, columnIndex: 1, value: "x" },
      { rowIndex: 2, columnIndex: 0, value: "new" },
    ]);
  });

  it("empties a cell the new row no longer has and leaves rows below alone", () => {
    expect(tableDiff([["a", "b"], ["keep"]], [["a"]])).toEqual([
      { rowIndex: 0, columnIndex: 1, value: "" },
    ]);
  });
});
