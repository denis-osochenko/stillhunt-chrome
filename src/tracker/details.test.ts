import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import type { Cell } from "./parse";
import {
  cleanDetailName,
  cleanDetailValue,
  DETAIL_NAME_MAX,
  DETAIL_VALUE_MAX,
  DETAILS_HEADER,
  DETAILS_TITLE,
  detailRows,
  detailsTable,
  isBlankDetailsTable,
  isValidDetailValue,
  parseDetails,
  PREDEFINED_DETAIL_NAMES,
  predefinedDetails,
  typedDetailCells,
  validateDetailName,
} from "./details";

const HEADER: Cell[] = ["Name", "Value"];

describe("constants", () => {
  it("names the tab and its header, and lists the predefined names in order", () => {
    expect(DETAILS_TITLE).toBe("My details");
    expect([...DETAILS_HEADER]).toEqual(["Name", "Value"]);
    expect([...PREDEFINED_DETAIL_NAMES]).toEqual([
      "Full name",
      "Email",
      "Phone",
      "LinkedIn",
      "GitHub",
      "Website",
    ]);
    expect(DETAIL_NAME_MAX).toBe(40);
    expect(DETAIL_VALUE_MAX).toBe(500);
  });
});

describe("predefinedDetails", () => {
  it("gives every predefined name an empty value", () => {
    expect(predefinedDetails()).toEqual(
      PREDEFINED_DETAIL_NAMES.map((name) => ({ name, value: "" })),
    );
  });

  it("returns fresh objects on each call", () => {
    const first = predefinedDetails();
    must(first[0]).value = "changed";
    expect(predefinedDetails()[0]).toEqual({ name: "Full name", value: "" });
  });
});

describe("isBlankDetailsTable", () => {
  it("treats no rows, empty rows and whitespace-only cells as blank", () => {
    expect(isBlankDetailsTable([])).toBe(true);
    expect(isBlankDetailsTable([[]])).toBe(true);
    expect(
      isBlankDetailsTable([
        ["", null],
        [" \t", ""],
      ]),
    ).toBe(true);
  });

  it("is false once any cell holds text, the header included", () => {
    expect(isBlankDetailsTable([HEADER])).toBe(false);
    expect(isBlankDetailsTable([["", ""], ["x"]])).toBe(false);
    expect(isBlankDetailsTable([[0]])).toBe(false);
  });
});

describe("parseDetails", () => {
  it("reads a missing tab as the predefined names with no values", () => {
    expect(parseDetails([])).toEqual(predefinedDetails());
  });

  it("reads a blank tab as the predefined names, not as no details", () => {
    expect(parseDetails([[], ["", null]])).toEqual(predefinedDetails());
  });

  it("reads a header-only tab as no details at all", () => {
    expect(parseDetails([HEADER])).toEqual([]);
  });

  it("reads the rows below the header in sheet order, values trimmed", () => {
    expect(
      parseDetails([
        HEADER,
        ["  Phone  ", " +48 555 010 199 "],
        ["LinkedIn", "https://linkedin.com/in/x"],
        ["Website", ""],
      ]),
    ).toEqual([
      { name: "Phone", value: "+48 555 010 199" },
      { name: "LinkedIn", value: "https://linkedin.com/in/x" },
      { name: "Website", value: "" },
    ]);
  });

  it("ignores a row without a name, whatever else it holds", () => {
    expect(
      parseDetails([
        HEADER,
        ["", "orphan value"],
        ["   ", "spaces only"],
        ["Email", "a@b.c", "extra", "more"],
      ]),
    ).toEqual([{ name: "Email", value: "a@b.c" }]);
  });

  it("keeps the first of rows with the same name, matched through fold", () => {
    expect(
      parseDetails([
        HEADER,
        ["GitHub", "first"],
        ["  github ", "second"],
        ["GITHUB", "third"],
        ["Email", "e"],
      ]),
    ).toEqual([
      { name: "GitHub", value: "first" },
      { name: "Email", value: "e" },
    ]);
  });

  it("treats names that differ only by inner spaces or NBSP as one name", () => {
    expect(
      parseDetails([HEADER, ["Full name", "a"], ["Full\u00a0 name", "b"]]),
    ).toEqual([{ name: "Full name", value: "a" }]);
  });

  it("reads a value that looks like a number or a formula as text", () => {
    expect(
      parseDetails([
        HEADER,
        ["Phone", "0012"],
        ["Website", 12.5],
        ["Email", "=SUM(1,2)"],
        ["Full name", true],
      ]),
    ).toEqual([
      { name: "Phone", value: "0012" },
      { name: "Website", value: "12.5" },
      { name: "Email", value: "=SUM(1,2)" },
      { name: "Full name", value: "true" },
    ]);
  });

  it("does not let a row count when its name cell is missing", () => {
    expect(parseDetails([HEADER, [], ["Email"]])).toEqual([
      { name: "Email", value: "" },
    ]);
  });
});

describe("detailRows", () => {
  it("gives the table index of every counted row, skipping ignored ones", () => {
    expect(
      detailRows([
        HEADER,
        ["", "skip"],
        ["Phone", "1"],
        ["phone", "dup"],
        ["Email", "2"],
      ]),
    ).toEqual([
      { row: 2, name: "Phone", value: "1" },
      { row: 4, name: "Email", value: "2" },
    ]);
  });

  it("is empty for a header-only tab and for no table", () => {
    expect(detailRows([HEADER])).toEqual([]);
    expect(detailRows([])).toEqual([]);
  });
});

describe("detailsTable", () => {
  it("writes the header and one row per detail, in order", () => {
    expect(
      detailsTable([
        { name: "Phone", value: "+1" },
        { name: "Website", value: "" },
      ]),
    ).toEqual([
      ["Name", "Value"],
      ["Phone", "+1"],
      ["Website", ""],
    ]);
  });

  it("writes only the header for no details", () => {
    expect(detailsTable([])).toEqual([["Name", "Value"]]);
  });

  it("round-trips through parseDetails", () => {
    const details = [
      { name: "Full name", value: "Alex Morgan" },
      { name: "Website", value: "" },
    ];
    expect(parseDetails(detailsTable(details))).toEqual(details);
  });
});

describe("cleanDetailName", () => {
  it("trims the name and keeps its inner spaces as typed", () => {
    expect(cleanDetailName("  Full   name ")).toBe("Full   name");
  });
});

describe("cleanDetailValue", () => {
  it("trims the value and turns line breaks into single spaces", () => {
    expect(cleanDetailValue("  line one\r\nline two\n")).toBe(
      "line one line two",
    );
    expect(cleanDetailValue("a \n\n  b")).toBe("a b");
  });

  it("keeps a leading plus, zero or equals sign", () => {
    expect(cleanDetailValue(" +48 555 ")).toBe("+48 555");
    expect(cleanDetailValue("0012")).toBe("0012");
    expect(cleanDetailValue("=1+1")).toBe("=1+1");
  });

  it("returns an empty string for blank input", () => {
    expect(cleanDetailValue("  \n ")).toBe("");
  });
});

describe("validateDetailName", () => {
  it("accepts a new name", () => {
    expect(validateDetailName("Twitter", ["Email", "Phone"])).toBeNull();
  });

  it("refuses an empty or blank name", () => {
    expect(validateDetailName("", [])).toBe("empty");
    expect(validateDetailName("  \t ", [])).toBe("empty");
  });

  it("counts length in characters, allowing up to 40", () => {
    expect(validateDetailName("a".repeat(DETAIL_NAME_MAX), [])).toBeNull();
    expect(validateDetailName("a".repeat(DETAIL_NAME_MAX + 1), [])).toBe(
      "tooLong",
    );
    // A surrogate pair is one character.
    expect(validateDetailName("😀".repeat(DETAIL_NAME_MAX), [])).toBeNull();
    expect(validateDetailName("😀".repeat(DETAIL_NAME_MAX + 1), [])).toBe(
      "tooLong",
    );
  });

  it("checks length after trimming", () => {
    expect(
      validateDetailName(`  ${"a".repeat(DETAIL_NAME_MAX)}  `, []),
    ).toBeNull();
  });

  it("refuses a name already used, ignoring case and extra spaces", () => {
    expect(validateDetailName("github", ["GitHub"])).toBe("taken");
    expect(validateDetailName("  Full \t name ", ["Full name"])).toBe("taken");
    expect(validateDetailName("Full\u00a0name", ["Full name"])).toBe("taken");
  });
});

describe("isValidDetailValue", () => {
  it("accepts up to 500 characters after cleaning", () => {
    expect(isValidDetailValue("x".repeat(DETAIL_VALUE_MAX))).toBe(true);
    expect(isValidDetailValue("x".repeat(DETAIL_VALUE_MAX + 1))).toBe(false);
  });

  it("measures the cleaned value: surrounding blanks do not count", () => {
    expect(isValidDetailValue(`  ${"x".repeat(DETAIL_VALUE_MAX)}  `)).toBe(
      true,
    );
  });

  it("accepts an empty value", () => {
    expect(isValidDetailValue("")).toBe(true);
  });
});

describe("typedDetailCells", () => {
  it("finds the Name and Value cells below the header that hold a number or a boolean", () => {
    const table: Cell[][] = [
      HEADER,
      ["Start", 46387],
      ["Remote", true, "kept"],
      [7, "Text"],
      ["Email", "a@x.io"],
    ];
    expect([...typedDetailCells(table)]).toEqual([
      ["1:1", "46387"],
      ["2:1", "true"],
      ["3:0", "7"],
    ]);
  });

  it("is empty when no Name or Value cell is typed", () => {
    expect(typedDetailCells([HEADER, ["Phone", "+48 1"]]).size).toBe(0);
  });
});
