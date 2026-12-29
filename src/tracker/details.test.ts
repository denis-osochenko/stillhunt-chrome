import { describe, expect, it } from "vitest";
import {
  applyDetailChanges,
  cleanDetail,
  countedRows,
  detailColumns,
  namedRows,
  oneLine,
  parseDetails,
  PREDEFINED_DETAILS,
  type Detail,
  type ShownDetailChange,
} from "./details";

const d = (name: string, value = ""): Detail => ({ name, value });
const seeded = PREDEFINED_DETAILS.map((n) => d(n));

describe("parseDetails", () => {
  it("reads name and value in sheet order", () => {
    const table = [
      ["Name", "Value"],
      ["Phone", "+48 555 010 199"],
      ["Full name", "Alex Morgan"],
      ["Website"],
    ];
    expect(parseDetails(table)).toEqual([
      d("Phone", "+48 555 010 199"),
      d("Full name", "Alex Morgan"),
      d("Website"),
    ]);
  });

  it.each([
    ["a missing tab", undefined],
    ["an empty tab", []],
    ["a tab of blank cells", [["", " "], [], [""]]],
  ])("reads %s as the predefined names without values", (_, table) => {
    expect(parseDetails(table)).toEqual(seeded);
  });

  it("reads a tab with only its header row as no details", () => {
    expect(parseDetails([["Name", "Value"]])).toEqual([]);
    expect(
      parseDetails([
        ["Name", "Value"],
        ["", ""],
      ]),
    ).toEqual([]);
  });

  it("ignores a row without a name, and a repeated name after the first", () => {
    const table = [
      ["Name", "Value"],
      ["", "lost"],
      ["\u200B ", "invisible"],
      ["GitHub", "first"],
      [" git\u200BHUB ", "second"],
      ["Full  name", "a"],
      ["full name", "b"],
    ];
    expect(parseDetails(table)).toEqual([
      d("GitHub", "first"),
      d("Full  name", "a"),
    ]);
  });

  it("keeps a value exactly as stored, but a value of spaces is no value", () => {
    const table = [
      ["Name", "Value"],
      ["A", " x  y "],
      ["B", "  "],
      ["C", "two\nlines"],
      ["D", 7],
      ["E", true],
    ];
    expect(parseDetails(table).map((x) => x.value)).toEqual([
      " x  y ",
      "",
      "two\nlines",
      "7",
      "true",
    ]);
  });

  it("finds the columns by their headers", () => {
    const table = [
      ["Note", " VALUE ", "name"],
      ["mine", "v", "GitHub"],
    ];
    expect(parseDetails(table)).toEqual([d("GitHub", "v")]);
  });
});

describe("detailColumns", () => {
  it.each([
    [["Name", "Value"], 0, 1],
    [["Note", "Name", "x", "Value"], 1, 3],
    [["x", "Name"], 1, 2],
    [["Label", "Value"], 0, 1],
    [["Value", "Label"], 1, 0],
    [["What", "Text"], 0, 1],
  ])("%j", (header, name, value) => {
    expect(detailColumns([header])).toEqual({ name, value });
  });
});

describe("namedRows and countedRows", () => {
  it("number the rows with the header at 0 and tell repeats apart", () => {
    const table = [["Name", "Value"], ["A", "1"], [], ["a", "2"], ["B", "3"]];
    expect(namedRows(table).map((r) => r.row)).toEqual([1, 3, 4]);
    expect(countedRows(table).map((r) => r.row)).toEqual([1, 4]);
  });
});

describe("cleanDetail and oneLine", () => {
  it("trim, and turn line breaks into one space", () => {
    expect(cleanDetail("  a \r\n  b\n")).toBe("a b");
    expect(oneLine(" a\nb ")).toBe(" a b ");
    expect(cleanDetail("a  b")).toBe("a  b");
  });
});

describe("applyDetailChanges", () => {
  const base = [d("A", "1"), d("B", "2"), d("C", "3")];
  const run = (...c: ShownDetailChange[]) => applyDetailChanges(base, c);

  it("edits, adds at the end and removes", () => {
    expect(
      run(
        { type: "editDetail", name: "a", field: "value", text: "9" },
        { type: "editDetail", name: "B", field: "name", text: "Bee" },
        { type: "addDetail", name: "D", value: "4" },
        { type: "removeDetail", name: "C", token: "t" },
      ),
    ).toEqual([d("A", "9"), d("Bee", "2"), d("D", "4")]);
    expect(base).toEqual([d("A", "1"), d("B", "2"), d("C", "3")]);
  });

  it("puts a removed detail back under the one it stood under", () => {
    const back = (after: string | null) =>
      run({ type: "restoreDetail", name: "X", value: "x", after }).map(
        (x) => x.name,
      );
    expect(back("B")).toEqual(["A", "B", "X", "C"]);
    expect(back(null)).toEqual(["X", "A", "B", "C"]);
    expect(back("gone")).toEqual(["A", "B", "C", "X"]);
  });

  it("changes nothing when the list already holds the change", () => {
    const changes: ShownDetailChange[] = [
      { type: "editDetail", name: "A", field: "value", text: "9" },
      { type: "editDetail", name: "B", field: "name", text: "Bee" },
      { type: "addDetail", name: "D", value: "4" },
      { type: "removeDetail", name: "C", token: "t" },
      { type: "restoreDetail", name: "A", value: "9", after: null },
    ];
    const once = applyDetailChanges(base, changes);
    expect(applyDetailChanges(once, changes)).toEqual(once);
  });

  it("skips a change that cannot apply", () => {
    expect(
      run(
        { type: "editDetail", name: "Z", field: "value", text: "9" },
        { type: "editDetail", name: "A", field: "name", text: "b" },
        { type: "addDetail", name: "c", value: "9" },
      ),
    ).toEqual(base);
  });

  it("lets a name change its case", () => {
    expect(
      run({ type: "editDetail", name: "A", field: "name", text: "a" })[0],
    ).toEqual(d("a", "1"));
  });
});
