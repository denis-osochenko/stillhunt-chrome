import { describe, expect, it } from "vitest";
import {
  applyDetailOp,
  detailsTable,
  parseDetails,
  readDetailTab,
  type Detail,
  type DetailOp,
  type RemovedDetail,
} from "./details";

const list: Detail[] = [
  { name: "Email", value: "a@example.com" },
  { name: "Phone", value: "+48 555 010 199" },
  { name: "GitHub", value: "" },
];
const removed = (over: Partial<RemovedDetail> = {}): RemovedDetail => ({
  name: "Phone",
  value: "+48 555 010 199",
  after: "Email",
  offset: 1,
  twins: 1,
  rowIndex: 2,
  cells: ["Phone", "+48 555 010 199"],
  ...over,
});

describe("detailsTable", () => {
  it("is the header and the predefined names without values", () => {
    expect(detailsTable()).toEqual([
      ["Name", "Value"],
      ["Full name", ""],
      ["Email", ""],
      ["Phone", ""],
      ["LinkedIn", ""],
      ["GitHub", ""],
      ["Website", ""],
    ]);
  });
});

describe("parseDetails", () => {
  it("keeps the order of the rows and trims both cells", () => {
    expect(
      parseDetails([["Name", "Value"], [" Phone ", " +48 1 "], ["Email"]]),
    ).toEqual([
      { name: "Phone", value: "+48 1" },
      { name: "Email", value: "" },
    ]);
  });
  it("ignores rows without a name and rows repeating an earlier name", () => {
    expect(
      parseDetails([
        ["Name", "Value"],
        ["", "lost"],
        ["GitHub", "first"],
        [" git  hub", "other"],
        ["GITHUB ", "second"],
      ]),
    ).toEqual([
      { name: "GitHub", value: "first" },
      { name: "git  hub", value: "other" },
    ]);
  });
  it.each([
    ["missing", undefined],
    ["without cells", []],
    ["blank", [["", " "], [null]]],
  ])("reads a %s tab as null", (_, table) => {
    expect(parseDetails(table)).toBeNull();
  });
  it("reads a header alone as an empty list", () => {
    expect(parseDetails([["Name", "Value"]])).toEqual([]);
  });
});

describe("readDetailTab", () => {
  it.each([
    ["moved columns", ["Note", "VALUE", " name "], 2, 1],
    ["no known header", ["a", "b"], 0, 1],
    ["only Value, in A", ["Value", "x"], 1, 0],
    ["only Name, in B", ["x", "Name"], 1, 2],
  ])("finds the columns: %s", (_, header, nameCol, valueCol) => {
    expect(readDetailTab([header])).toMatchObject({ nameCol, valueCol });
  });
});

describe("applyDetailOp", () => {
  const cases: [string, DetailOp, Detail[]][] = [
    [
      "sets a value, keeping the name's spelling",
      { type: "setDetail", name: "github", value: "x" },
      [...list.slice(0, 2), { name: "GitHub", value: "x" }],
    ],
    [
      "renames in place",
      { type: "renameDetail", name: "Phone", to: "Mobile", value: "" },
      [
        list[0] as Detail,
        { name: "Mobile", value: "+48 555 010 199" },
        list[2] as Detail,
      ],
    ],
    [
      "changes only the case of a name",
      { type: "renameDetail", name: "GitHub", to: "github", value: "" },
      [...list.slice(0, 2), { name: "github", value: "" }],
    ],
    [
      "does not rename onto a name in use",
      { type: "renameDetail", name: "Phone", to: "EMAIL", value: "" },
      list,
    ],
    [
      "adds at the end",
      { type: "addDetail", name: "City", value: "Oslo" },
      [...list, { name: "City", value: "Oslo" }],
    ],
    [
      "removes",
      { type: "removeDetail", name: "phone", id: "1" },
      [list[0] as Detail, list[2] as Detail],
    ],
    [
      "ignores a missing name",
      { type: "setDetail", name: "Q", value: "" },
      list,
    ],
  ];
  it.each(cases)("%s, also when applied twice", (_, op, expected) => {
    const once = applyDetailOp(list, op);
    expect(once).toEqual(expected);
    expect(applyDetailOp(once, op)).toEqual(expected);
  });

  it.each([
    ["below the detail it stood under", removed(), 1],
    ["first", removed({ after: null, rowIndex: 1 }), 0],
    ["at its old row when that detail is gone", removed({ after: "Q" }), 1],
  ])("restores a detail %s", (_, row, at) => {
    const rest = [list[0] as Detail, list[2] as Detail];
    const back = applyDetailOp(rest, { type: "restoreDetail", row });
    expect(back[at]).toEqual(list[1]);
    expect(back).toHaveLength(3);
    expect(applyDetailOp(back, { type: "restoreDetail", row })).toEqual(back);
  });
});
