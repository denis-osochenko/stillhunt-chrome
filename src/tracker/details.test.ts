import { describe, expect, it } from "vitest";
import {
  detailNameError,
  detailRows,
  detailsTable,
  detailValueError,
  parseDetails,
  PREDEFINED_DETAILS,
} from "./details";
import { parseTracker } from "./parse";

describe("parseDetails", () => {
  it("reads the rows in sheet order, trimmed, with an empty value for a blank cell", () => {
    expect(
      parseDetails([
        ["Name", "Value"],
        [" Phone ", " +48 555 010 199 "],
        ["LinkedIn", "https://linkedin.com/in/alex-morgan-example"],
        ["Website"],
      ]),
    ).toEqual([
      { name: "Phone", value: "+48 555 010 199" },
      {
        name: "LinkedIn",
        value: "https://linkedin.com/in/alex-morgan-example",
      },
      { name: "Website", value: "" },
    ]);
  });

  it("ignores rows without a name and the repeats of a name", () => {
    expect(
      parseDetails([
        ["Name", "Value"],
        ["", "orphan"],
        ["GitHub", "first"],
        [],
        [" git\u200bhub ", "second"],
        ["Full  Name", "a"],
        ["full name", "b"],
      ]),
    ).toEqual([
      { name: "GitHub", value: "first" },
      { name: "Full  Name", value: "a" },
    ]);
  });

  it("tells a blank tab (null) from one with only its header row (empty)", () => {
    expect(parseDetails([])).toBeNull();
    expect(parseDetails([["", null], [" "]])).toBeNull();
    expect(parseDetails([["Name", "Value"]])).toEqual([]);
  });

  it("finds the columns by their headers, else takes the first two", () => {
    expect(
      parseDetails([
        ["Note", " VALUE ", "Name"],
        ["n", "v", "Email"],
      ]),
    ).toEqual([{ name: "Email", value: "v" }]);
    expect(
      parseDetails([
        ["What", "Text", "Note"],
        ["Email", "v", "n"],
      ]),
    ).toEqual([{ name: "Email", value: "v" }]);
  });

  it("detailRows keeps the repeats and their row numbers", () => {
    expect(
      detailRows([
        ["Name", "Value"],
        ["A", "1"],
        ["", "x"],
        ["a", "2"],
      ]),
    ).toEqual([
      { index: 1, name: "A", value: "1" },
      { index: 3, name: "a", value: "2" },
    ]);
  });
});

describe("the tracker's schema", () => {
  const main = [["Company", "Title"]];
  it("has the details of the tab, and no key while the tab is missing or blank", () => {
    const details = detailsTable([{ name: "Email", value: "a@b.test" }]);
    expect(parseTracker({ main, details }).schema.details).toEqual([
      { name: "Email", value: "a@b.test" },
    ]);
    expect(parseTracker({ main }).schema).not.toHaveProperty("details");
    expect(parseTracker({ main, details: [[""]] }).schema).not.toHaveProperty(
      "details",
    );
  });
});

describe("rules for a name and a value", () => {
  it("predefined names come in the PRD's order, without values", () => {
    expect(PREDEFINED_DETAILS).toEqual(
      ["Full name", "Email", "Phone", "LinkedIn", "GitHub", "Website"].map(
        (name) => ({ name, value: "" }),
      ),
    );
  });

  it("a name is required, unique ignoring case and spaces, and at most 40 characters", () => {
    const others = [{ name: "GitHub", value: "" }];
    expect(detailNameError("  ", others)).toBe("Give this detail a name.");
    expect(detailNameError(" GIT\u00adhub ", others)).toBe(
      "“GitHub” is already in the list.",
    );
    expect(detailNameError(` ${"x".repeat(40)} `, others)).toBeNull();
    expect(detailNameError("x".repeat(41), others)).toMatch(/40 characters/);
  });

  it("a value has at most 500 characters", () => {
    expect(detailValueError("x".repeat(500))).toBeNull();
    expect(detailValueError("x".repeat(501))).toMatch(/500 characters/);
  });
});
