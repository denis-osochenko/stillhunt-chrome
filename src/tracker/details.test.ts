import { describe, expect, it } from "vitest";
import {
  applyChanges,
  cleanDetailText,
  detailColumns,
  detailRows,
  detailsTable,
  nameProblem,
  parseDetails,
  valueProblem,
  type Detail,
  isApplied,
  type DetailChange,
} from "./details";
import { restoreOf } from "@@/test/helpers/details";

const SEED = [
  "Full name",
  "Email",
  "Phone",
  "LinkedIn",
  "GitHub",
  "Website",
].map((name) => ({ name, value: "" }));

const LIST: Detail[] = [
  { name: "Email", value: "a@b.c" },
  { name: "GitHub", value: "gh" },
  { name: "Phone", value: "" },
];

type Kept = Parameters<typeof restoreOf>[0];
const removed = (over: Partial<Kept> = {}): Kept => ({
  name: "GitHub",
  value: "gh",
  after: "Email",
  ...over,
});

describe("parseDetails", () => {
  it.each([
    ["missing", undefined],
    ["without cells", []],
    ["with blank cells only", [["", " "], [null]]],
  ])("a tab that is %s has the predefined names", (_, table) => {
    expect(parseDetails(table)).toEqual(SEED);
  });

  it("the new tab reads as the predefined names", () => {
    expect(parseDetails(detailsTable())).toEqual(SEED);
  });

  it("a tab with only its header has no details", () => {
    expect(parseDetails([["Name", "Value"]])).toEqual([]);
  });

  it("keeps row order, skips rows without a name and repeated names", () => {
    expect(
      parseDetails([
        ["Name", "Value", "Notes"],
        ["Phone", "1"],
        ["", "orphan", "x"],
        ["GitHub", "first"],
        [" git\u200Bhub ", "second"],
        [],
        ["Email"],
      ]),
    ).toEqual([
      { name: "Phone", value: "1" },
      { name: "GitHub", value: "first" },
      { name: "Email", value: "" },
    ]);
  });

  it("trims names, keeps values as stored, and reads a value of spaces as none", () => {
    expect(
      parseDetails([
        ["Name", "Value"],
        ["  Portfolio ", " https://x.y  "],
        ["Blank", "   "],
      ]),
    ).toEqual([
      { name: "Portfolio", value: " https://x.y  " },
      { name: "Blank", value: "" },
    ]);
  });

  it("finds the columns by heading", () => {
    expect(
      parseDetails([
        ["Notes", "VALUE", " name "],
        ["n", "v", "GitHub"],
      ]),
    ).toEqual([{ name: "GitHub", value: "v" }]);
  });
});

it.each([
  [["Name", "Value"], 0, 1],
  [["Value", "Name"], 1, 0],
  [["Name"], 0, 1],
  [["", "Name"], 1, 0],
  [["Value"], 1, 0],
  [["", "Value"], 0, 1],
  [["Field", "Content"], 0, 1],
  [[], 0, 1],
])("detailColumns(%j): name %i, value %i", (header, name, value) => {
  expect(detailColumns(header)).toEqual({ name, value });
});

it("detailRows gives each row's index in the tab", () => {
  expect(
    detailRows([["Name", "Value"], [], ["A", "1"], ["a", "2"], ["B", 3]]),
  ).toEqual([
    { name: "A", value: "1", row: 2 },
    { name: "B", value: "3", row: 4 },
  ]);
});

describe("problems", () => {
  it("a name must be there and free, ignoring case and spaces", () => {
    expect(nameProblem("", LIST)).toBe("Give this detail a name.");
    expect(nameProblem("\u200B", LIST)).toBe("Give this detail a name.");
    expect(nameProblem("  git  hub", LIST)).toBeNull();
    expect(nameProblem("GITHUB ", LIST)).toBe(
      "“GitHub” is already in the list.",
    );
  });

  it("limits are 40 and 500 characters", () => {
    expect(nameProblem("n".repeat(40), LIST)).toBeNull();
    expect(nameProblem("n".repeat(41), LIST)).toContain("40");
    expect(valueProblem("v".repeat(500))).toBeNull();
    expect(valueProblem("v".repeat(501))).toContain("500");
  });

  it("typed text is trimmed and put on one line", () => {
    expect(cleanDetailText("  a \r\n b  c ")).toBe("a b  c");
  });
});

describe("applyChanges", () => {
  const names = (l: Detail[]) => l.map((d) => d.name);

  it("adds at the end, renames in place, sets a value", () => {
    expect(
      applyChanges(LIST, [
        { kind: "add", name: "Site", value: "s" },
        { kind: "rename", name: "email", to: "Mail" },
        { kind: "setValue", name: "phone", value: "+1" },
      ]),
    ).toEqual([
      { name: "Mail", value: "a@b.c" },
      { name: "GitHub", value: "gh" },
      { name: "Phone", value: "+1" },
      { name: "Site", value: "s" },
    ]);
  });

  it("restores a removed detail below the one that was above it", () => {
    const without = applyChanges(LIST, [{ kind: "remove", name: "GitHub" }]);
    expect(names(without)).toEqual(["Email", "Phone"]);
    const back = (r: Kept) => applyChanges(without, [restoreOf(r)]);
    expect(back(removed())).toEqual(LIST);
    expect(names(back(removed({ after: null })))[0]).toBe("GitHub");
    expect(names(back(removed({ after: "Gone" })))[2]).toBe("GitHub");
  });

  it("changes that do not fit leave the list as it is", () => {
    expect(
      applyChanges(LIST, [
        { kind: "add", name: "github", value: "other" },
        { kind: "rename", name: "Phone", to: "EMAIL" },
        { kind: "rename", name: "Gone", to: "New" },
        { kind: "setValue", name: "Gone", value: "x" },
        { kind: "remove", name: "Gone" },
        restoreOf(removed({ value: "other" })),
      ]),
    ).toEqual(LIST);
  });

  it("gives the same list when the changes run again", () => {
    const changes = [
      { kind: "rename", name: "GitHub", to: "Git" },
      { kind: "add", name: "GitHub", value: "new" },
      { kind: "remove", name: "Email" },
    ] as const;
    const once = applyChanges(LIST, changes);
    expect(names(once)).toEqual(["Git", "Phone", "GitHub"]);
    expect(applyChanges(once, changes)).toEqual(once);
  });
});

describe("isApplied", () => {
  const list = [
    { name: "Phone", value: "1" },
    { name: "Git", value: "" },
  ];
  it.each<[boolean, DetailChange]>([
    [true, { kind: "setValue", name: "phone", value: "1" }],
    [false, { kind: "setValue", name: "Phone", value: "2" }],
    [false, { kind: "setValue", name: "Gone", value: "" }],
    [true, { kind: "add", name: "Git", value: "" }],
    [false, { kind: "add", name: "Site", value: "" }],
    [true, { kind: "rename", name: "GitHub", to: "Git" }],
    [false, { kind: "rename", name: "Phone", to: "Mobile" }],
    // The new name is somebody else's as long as the old one is there.
    [false, { kind: "rename", name: "Phone", to: "Git" }],
    [true, { kind: "rename", name: "phone", to: "Phone" }],
    [false, { kind: "rename", name: "Phone", to: "PHONE" }],
    [true, { kind: "remove", name: "GitHub" }],
    [false, { kind: "remove", name: "Phone" }],
    [true, restoreOf({ name: "Phone", value: "1", after: null })],
    [false, restoreOf({ name: "Site", value: "1", after: null })],
    [false, restoreOf({ name: "Phone", value: "old", after: null })],
  ])("%s: %j", (want, change) => {
    expect(isApplied(list, change)).toBe(want);
  });
});
