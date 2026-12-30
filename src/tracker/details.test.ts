import { describe, expect, it } from "vitest";
import {
  applyDetailChange,
  detailNameError,
  detailValueError,
  duplicateDetail,
  missingDetail,
  parseDetails,
  PREDEFINED_DETAILS,
  readDetailsTable,
  seedDetailsTable,
  type Detail,
  type DetailChange,
} from "./details";
import type { Cell } from "./parse";

const PREDEFINED: Detail[] = [
  "Full name",
  "Email",
  "Phone",
  "LinkedIn",
  "GitHub",
  "Website",
].map((name) => ({ name, value: "" }));

const H = ["Name", "Value"];
const d = (name: string, value = ""): Detail => ({ name, value });

describe("parseDetails", () => {
  it.each<[string, Cell[][] | undefined]>([
    ["missing", undefined],
    ["empty", []],
    [
      "blank",
      [
        ["", null],
        [null, ""],
      ],
    ],
    ["whitespace-only", [[" "], ["\t", "  "]]],
  ])("a %s tab reads as the predefined names without values", (_, table) => {
    expect(parseDetails(table)).toEqual(PREDEFINED);
    expect(readDetailsTable(table).blank).toBe(true);
  });

  it("a tab with only its header row has no details", () => {
    expect(parseDetails([H])).toEqual([]);
    expect(readDetailsTable([H])).toMatchObject({ blank: false, lastRow: 0 });
  });

  it("keeps the row order and trims names and values", () => {
    expect(
      parseDetails([H, [" Phone ", " +48 555 "], ["Email"], ["A", null]]),
    ).toEqual([d("Phone", "+48 555"), d("Email"), d("A")]);
  });

  it("ignores rows without a name, also one of invisible characters", () => {
    expect(
      parseDetails([H, ["", "x"], ["\u200B", "y"], ["Email", "z"]]),
    ).toEqual([d("Email", "z")]);
  });

  it.each([
    ["case", "GITHUB"],
    ["spaces", "  Git  Hub "],
    ["full-width letters", "ＧｉｔＨｕｂ"],
  ])("the first of two names that differ in %s counts", (_, other) => {
    const first = other.includes("  ") ? "git hub" : "GitHub";
    expect(parseDetails([H, [first, "1"], [other, "2"]])).toEqual([
      d(first, "1"),
    ]);
  });

  it("reads number and boolean cells as text and keeps a line break", () => {
    expect(
      parseDetails([
        H,
        [7, 12.5],
        ["Yes", true],
        ["Address", "Street 1\nCity"],
      ]),
    ).toEqual([
      d("7", "12.5"),
      d("Yes", "true"),
      d("Address", "Street 1\nCity"),
    ]);
  });

  it("shows a name and a value over the limits in full", () => {
    const name = "n".repeat(60);
    const value = "v".repeat(700);
    expect(parseDetails([H, [name, value]])).toEqual([d(name, value)]);
  });
});

describe("readDetailsTable columns", () => {
  it.each<[string, Cell[], { name: number; value: number }]>([
    ["in place", ["Name", "Value"], { name: 0, value: 1 }],
    ["moved", ["Note", " VALUE ", "name"], { name: 2, value: 1 }],
    ["repeated", ["Name", "Value", "Name", "Value"], { name: 0, value: 1 }],
    ["Name missing", ["Label", "Value"], { name: 0, value: 1 }],
    [
      "Name missing, Value first",
      ["Value", "Label"],
      {
        name: 1,
        value: 0,
      },
    ],
    [
      "Value missing, blank right of Name",
      ["Name", "", "Note"],
      {
        name: 0,
        value: 1,
      },
    ],
    [
      "Value missing, a header right of Name",
      ["Name", "Note"],
      {
        name: 0,
        value: 2,
      },
    ],
    ["both missing", ["Foo", "Bar"], { name: 0, value: 2 }],
    ["blank header row", ["", ""], { name: 0, value: 1 }],
  ])("%s", (_, header, columns) => {
    expect(readDetailsTable([header, ["x", "y"]]).columns).toEqual(columns);
  });

  it("reports the sheet row of each detail and the last row with text", () => {
    const t = readDetailsTable([
      H,
      ["A", "1"],
      ["", "ignored"],
      ["B", "2"],
      ["a", "again"],
      [],
      ["", "", "own"],
      ["", ""],
    ]);
    expect(t.rows).toEqual([
      { name: "A", value: "1", row: 1 },
      { name: "B", value: "2", row: 3 },
    ]);
    expect(t.lastRow).toBe(6);
  });
});

describe("seedDetailsTable", () => {
  it("is the header and the predefined names without values", () => {
    expect(seedDetailsTable()).toEqual([
      ["Name", "Value"],
      ...PREDEFINED_DETAILS.map((n) => [n, ""]),
    ]);
    expect(parseDetails(seedDetailsTable())).toEqual(PREDEFINED);
  });
});

describe("the checks of a name and a value", () => {
  it.each([
    ["", "Give this detail a name."],
    ["  ", "Give this detail a name."],
    ["\u200B", "Give this detail a name."],
    ["n".repeat(41), "A name can have up to 40 characters."],
    [`  ${"n".repeat(40)}  `, null],
    ["GitHub", null],
  ])("name %j", (text, message) => {
    expect(detailNameError(text)).toBe(message);
  });

  it.each([
    ["", null],
    [` ${"v".repeat(500)} `, null],
    ["v".repeat(501), "A value can have up to 500 characters."],
  ])("value %j", (text, message) => {
    expect(detailValueError(text)).toBe(message);
  });

  it("quotes the name in the other refusals", () => {
    expect(duplicateDetail(" GitHub ")).toBe(
      "“GitHub” is already in the list.",
    );
    expect(missingDetail("GitHub")).toBe(
      "“GitHub” is no longer in your sheet.",
    );
    expect(missingDetail(" GitHub ", "file")).toBe(
      "“GitHub” is no longer in your file.",
    );
  });
});

describe("applyDetailChange", () => {
  const list = [d("A", "1"), d("B", "2"), d("C", "3")];
  const names = (change: DetailChange) =>
    applyDetailChange(list, change).map((x) => x.name);

  it("set changes the value or the name of the folded name", () => {
    expect(
      applyDetailChange(list, {
        kind: "set",
        name: " b ",
        field: "value",
        text: " x ",
      }),
    ).toEqual([d("A", "1"), d("B", "x"), d("C", "3")]);
    expect(
      applyDetailChange(list, {
        kind: "set",
        name: "B",
        field: "name",
        text: "b2",
      }),
    ).toEqual([d("A", "1"), d("b2", "2"), d("C", "3")]);
  });

  it("a change of case only of its own name is applied", () => {
    expect(names({ kind: "set", name: "B", field: "name", text: "b" })).toEqual(
      ["A", "b", "C"],
    );
  });

  it("add goes last", () => {
    expect(
      applyDetailChange(list, { kind: "add", name: " D ", value: " 4 " }),
    ).toEqual([...list, d("D", "4")]);
  });

  it("remove takes the detail out", () => {
    expect(names({ kind: "remove", name: "a" })).toEqual(["B", "C"]);
  });

  it.each<[string | null, string[]]>([
    ["B", ["A", "B", "New", "C"]],
    [null, ["New", "A", "B", "C"]],
    ["Gone", ["A", "B", "C", "New"]],
  ])("restore after %j", (after, expected) => {
    expect(
      names({
        kind: "restore",
        name: "New",
        value: "v",
        after,
        offset: 1,
        row: 1,
        twins: 0,
      }),
    ).toEqual(expected);
  });

  it("restore of a name that is back keeps the first of the two", () => {
    expect(
      applyDetailChange(list, {
        kind: "restore",
        name: "c",
        value: "old",
        after: null,
        offset: 1,
        row: 1,
        twins: 0,
      }),
    ).toEqual([d("c", "old"), d("A", "1"), d("B", "2")]);
  });

  it.each<[string, DetailChange]>([
    [
      "set of an unknown name",
      { kind: "set", name: "X", field: "value", text: "1" },
    ],
    [
      "rename to a taken name",
      { kind: "set", name: "A", field: "name", text: "b" },
    ],
    ["rename to nothing", { kind: "set", name: "A", field: "name", text: " " }],
    ["remove of an unknown name", { kind: "remove", name: "X" }],
    ["add of a known name", { kind: "add", name: "a", value: "9" }],
    ["add without a name", { kind: "add", name: " ", value: "9" }],
  ])("%s leaves the list as it is", (_, change) => {
    expect(applyDetailChange(list, change)).toEqual(list);
  });

  it("does not change its input", () => {
    const before = structuredClone(list);
    applyDetailChange(list, { kind: "remove", name: "A" });
    applyDetailChange(list, {
      kind: "set",
      name: "A",
      field: "value",
      text: "z",
    });
    expect(list).toEqual(before);
  });
});
