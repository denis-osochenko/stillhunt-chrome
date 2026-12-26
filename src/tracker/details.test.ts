import { describe, expect, it } from "vitest";
import {
  applyDetailChange,
  detailsTable,
  nameError,
  parseDetails,
  PREDEFINED_DETAILS,
  predefinedDetails,
  shownDetails,
  type Detail,
  type DetailChange,
} from "./details";

const list: Detail[] = [
  { name: "Phone", value: "1" },
  { name: "GitHub", value: "g" },
];

describe("parseDetails", () => {
  it("tells a missing or blank tab (null) from a header-only one (none)", () => {
    expect(parseDetails(undefined)).toBeNull();
    expect(parseDetails([])).toBeNull();
    expect(parseDetails([["", null], ["  "]])).toBeNull();
    expect(parseDetails([["Name", "Value"]])).toEqual([]);
  });

  it("trims, skips nameless rows and keeps the first of a repeated name", () => {
    expect(
      parseDetails([
        ["Name", "Value"],
        [" Full  name ", " Alex "],
        ["", "lost"],
        ["full name", "second"],
        ["Phone", 123],
        ["Website"],
      ]),
    ).toEqual([
      { name: "Full  name", value: "Alex" },
      { name: "Phone", value: "123" },
      { name: "Website", value: "" },
    ]);
  });

  it("reads back the table of a new tab as the predefined names", () => {
    expect(parseDetails(detailsTable())).toEqual(predefinedDetails());
    expect(predefinedDetails().map((d) => d.name)).toEqual([
      ...PREDEFINED_DETAILS,
    ]);
  });
});

describe("nameError", () => {
  it.each([
    ["", "Give this detail a name."],
    ["   ", "Give this detail a name."],
    ["github", "“GitHub” is already in the list."],
    ["  GITHUB ", "“GitHub” is already in the list."],
    ["Git Hub", null],
  ])("%j → %s", (name, error) => {
    expect(nameError(name, ["GitHub"])).toBe(error);
  });
});

describe("applyDetailChange", () => {
  const cases: [DetailChange, string[]][] = [
    [{ kind: "rename", name: "phone", to: "Mobile" }, ["Mobile=1", "GitHub=g"]],
    [{ kind: "value", name: "GitHub", value: "h" }, ["Phone=1", "GitHub=h"]],
    [
      { kind: "add", detail: { name: "Web", value: "w" } },
      ["Phone=1", "GitHub=g", "Web=w"],
    ],
    [{ kind: "remove", name: "Phone" }, ["GitHub=g"]],
    [
      {
        kind: "restore",
        detail: { name: "Email", value: "e" },
        after: "Phone",
        position: 1,
      },
      ["Phone=1", "Email=e", "GitHub=g"],
    ],
  ];
  const text = (l: Detail[]) => l.map((d) => `${d.name}=${d.value}`);

  it.each(cases)("%j", (change, expected) => {
    const once = applyDetailChange(list, change);
    expect(text(once)).toEqual(expected);
    expect(text(applyDetailChange(once, change))).toEqual(expected);
    expect(text(list)).toEqual(["Phone=1", "GitHub=g"]);
  });

  it("does not rename onto another detail's name", () => {
    expect(
      applyDetailChange(list, {
        kind: "rename",
        name: "Phone",
        to: "GitHub",
      }),
    ).toEqual(list);
  });
});

describe("shownDetails", () => {
  it("shows the predefined names while there is no tab, under the waiting changes", () => {
    expect(shownDetails(null)).toEqual(predefinedDetails());
    expect(shownDetails(undefined)).toEqual(predefinedDetails());
    expect(
      shownDetails(null, [{ kind: "value", name: "Phone", value: "7" }])[2],
    ).toEqual({ name: "Phone", value: "7" });
    expect(shownDetails([])).toEqual([]);
  });
});
