import { describe, expect, it } from "vitest";
import {
  DETAIL_NAME_REQUIRED,
  PREDEFINED_DETAILS,
  cleanDetailText,
  detailGone,
  detailNameError,
  detailTaken,
  detailsOrDefault,
  filledDetails,
  isBlankDetails,
  parseDetailRows,
  resolveDetails,
  sameDetailName,
  seedDetailsTable,
} from "./details";

const predefined = PREDEFINED_DETAILS.map((name) => ({ name, value: "" }));

describe("the My details tab", () => {
  it("starts with the header and the six predefined names, without values", () => {
    expect(seedDetailsTable()).toEqual([
      ["Name", "Value"],
      ["Full name", ""],
      ["Email", ""],
      ["Phone", ""],
      ["LinkedIn", ""],
      ["GitHub", ""],
      ["Website", ""],
    ]);
  });

  it.each([
    ["a missing tab", undefined],
    ["an empty tab", []],
    ["a tab of blank cells", [["", " "], [null]]],
  ])("%s is blank and reads as the predefined names", (_, table) => {
    expect(isBlankDetails(table)).toBe(true);
    expect(resolveDetails(table)).toEqual(predefined);
  });

  it("a tab with only its header row is not blank and has no details", () => {
    const table = [["Name", "Value"]];
    expect(isBlankDetails(table)).toBe(false);
    expect(resolveDetails(table)).toEqual([]);
  });

  it("reads rows in tab order, trimmed, with the row each one sits on", () => {
    expect(
      parseDetailRows([
        ["Name", "Value"],
        [" Phone ", " +48 555 010 199 "],
        ["Website"],
        ["Full name", "Alex Morgan", "a note"],
      ]),
    ).toEqual([
      { name: "Phone", value: "+48 555 010 199", row: 1 },
      { name: "Website", value: "", row: 2 },
      { name: "Full name", value: "Alex Morgan", row: 3 },
    ]);
  });

  it("ignores a row without a name and every repeat of a name, whatever its case or spacing", () => {
    expect(
      resolveDetails([
        ["Name", "Value"],
        ["GitHub", "first"],
        ["", "orphan value"],
        [" GITHUB ", "second"],
        ["github", "third"],
        ["Email", "a@example.test"],
      ]),
    ).toEqual([
      { name: "GitHub", value: "first" },
      { name: "Email", value: "a@example.test" },
    ]);
  });

  it("never reads row 1 as a detail, whatever it holds", () => {
    expect(resolveDetails([["Phone", "123"]])).toEqual([]);
  });

  it("reads a number or boolean typed into the sheet as its text", () => {
    expect(
      resolveDetails([
        ["Name", "Value"],
        ["Phone", 48555010199],
        ["Remote", true],
      ]),
    ).toEqual([
      { name: "Phone", value: "48555010199" },
      { name: "Remote", value: "true" },
    ]);
  });
});

describe("names and values", () => {
  it("a stored text is one trimmed line", () => {
    expect(cleanDetailText("  a\r\nb\n c  ")).toBe("a b  c");
  });

  it("names are the same when they differ only in case or extra spaces", () => {
    expect(sameDetailName("Full  Name", " full name ")).toBe(true);
    expect(sameDetailName("Full name", "Fullname")).toBe(false);
  });

  it("refuses an empty name, a name over 40 characters and a taken one", () => {
    expect(detailNameError("  ", [])).toBe(DETAIL_NAME_REQUIRED);
    expect(detailNameError("x".repeat(41), [])).toBe(
      "A name can be up to 40 characters.",
    );
    expect(detailNameError("x".repeat(40), [])).toBeNull();
    expect(detailNameError(" github ", ["Email", "GitHub"])).toBe(
      "“github” is already in the list.",
    );
    expect(detailNameError("Portfolio", ["Email", "GitHub"])).toBeNull();
  });

  it("words its messages with typographic quotes", () => {
    expect(DETAIL_NAME_REQUIRED).toBe("Give this detail a name.");
    expect(detailTaken("GitHub")).toBe("“GitHub” is already in the list.");
    expect(detailGone("GitHub")).toBe("“GitHub” is no longer in your sheet.");
  });
});

describe("what the pages show", () => {
  it("a copy stored before the list existed reads as the predefined names", () => {
    expect(detailsOrDefault(undefined)).toEqual(predefined);
    expect(detailsOrDefault([])).toEqual([]);
  });

  it("the popup offers only details with a value, in order", () => {
    expect(
      filledDetails([
        { name: "Full name", value: "Alex" },
        { name: "Email", value: "" },
        { name: "Phone", value: "+48 555" },
      ]),
    ).toEqual([
      { name: "Full name", value: "Alex" },
      { name: "Phone", value: "+48 555" },
    ]);
  });
});
