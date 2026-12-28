import { describe, expect, it } from "vitest";
import {
  DETAIL_LIMITS,
  DETAIL_TEXT,
  SEED_DETAIL_NAMES,
  findDetailRow,
  isBlankDetails,
  nameProblem,
  parseDetails,
  seedDetailsTable,
  valueProblem,
} from "./details";
import type { Cell } from "./parse";

const HEADER: Cell[] = ["Name", "Value"];
const SEEDED = SEED_DETAIL_NAMES.map((name, i) => ({
  name,
  value: "",
  row: i + 2,
}));

describe("seedDetailsTable", () => {
  it("is the header and the six names in order, without values", () => {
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

  it("is a fresh table each time", () => {
    seedDetailsTable()[1]?.splice(1, 1, "changed");
    expect(seedDetailsTable()[1]).toEqual(["Full name", ""]);
  });
});

describe("isBlankDetails", () => {
  it.each<[string, Cell[][] | undefined]>([
    ["no table", undefined],
    ["an empty table", []],
    ["only empty cells", [["", null], [" "], []]],
  ])("%s is blank", (_, table) => {
    expect(isBlankDetails(table)).toBe(true);
  });

  it("a header, or any other text, is not blank", () => {
    expect(isBlankDetails([HEADER])).toBe(false);
    expect(isBlankDetails([[], ["", "", "note"]])).toBe(false);
    expect(isBlankDetails([[0]])).toBe(false);
  });
});

describe("parseDetails", () => {
  it.each<[string, Cell[][] | undefined]>([
    ["a missing tab", undefined],
    ["an empty table", []],
    ["a table of empty cells", [["", null], [" "]]],
  ])("%s gives the six predefined names without values", (_, table) => {
    expect(parseDetails(table)).toEqual(SEEDED);
  });

  it("a header-only table has no details", () => {
    expect(parseDetails([HEADER])).toEqual([]);
  });

  it("reads ragged rows in order, skipping nameless and repeated ones", () => {
    expect(
      parseDetails([
        HEADER,
        ["GitHub"],
        [],
        ["Phone", " +48 555 010 199 "],
        ["", "orphan"],
        [" github ", "second"],
        ["Blank", "   "],
      ]),
    ).toEqual([
      { name: "GitHub", value: "", row: 2 },
      { name: "Phone", value: "+48 555 010 199", row: 4 },
      { name: "Blank", value: "", row: 7 },
    ]);
  });

  it("skips the first row whatever it holds and reads other cells as text", () => {
    expect(
      parseDetails([
        ["x", "y"],
        [2024, 46381],
        ["Remote", true],
      ]),
    ).toEqual([
      { name: "2024", value: "46381", row: 2 },
      { name: "Remote", value: "true", row: 3 },
    ]);
  });

  it("returns a multi-line and a 600-character value whole, and a name as typed", () => {
    const long = "v".repeat(600);
    expect(
      parseDetails([HEADER, [" Cover  letter ", "a\nb"], ["Long", long]]),
    ).toEqual([
      { name: "Cover  letter", value: "a\nb", row: 2 },
      { name: "Long", value: long, row: 3 },
    ]);
  });
});

describe("findDetailRow", () => {
  const table: Cell[][] = [
    ["GitHub", "Value"],
    [],
    ["", "orphan"],
    ["Git  Hub", "1"],
    ["git hub", "2"],
  ];

  it("finds the first row of the name, never the header", () => {
    expect(findDetailRow(table, " GIT HUB ")).toBe(3);
    expect(findDetailRow(table, "GitHub")).toBe(-1);
  });

  it("an empty name matches no row", () => {
    expect(findDetailRow(table, " ")).toBe(-1);
  });
});

describe("nameProblem", () => {
  it("requires a name", () => {
    expect(nameProblem("", [])).toBe("Give this detail a name.");
    expect(nameProblem("   ", [])).toBe("Give this detail a name.");
  });

  it("allows up to 40 characters", () => {
    expect(nameProblem("a".repeat(40), [])).toBeNull();
    expect(nameProblem("a".repeat(41), [])).toBe(
      "A name can have up to 40 characters.",
    );
  });

  it("quotes the other detail's spelling when the name is taken", () => {
    expect(nameProblem(" git  hub ", ["Phone", "Git Hub"])).toBe(
      "“Git Hub” is already in the list.",
    );
    expect(nameProblem("GitHub", ["Phone", "Git Hub"])).toBeNull();
  });
});

describe("valueProblem", () => {
  it("allows up to 500 characters, not counting spaces around them", () => {
    expect(valueProblem("")).toBeNull();
    expect(valueProblem("a".repeat(500))).toBeNull();
    expect(valueProblem(` ${"a".repeat(500)} `)).toBeNull();
    expect(valueProblem("a".repeat(501))).toBe(
      "A value can have up to 500 characters.",
    );
  });

  it("refuses a line break", () => {
    expect(valueProblem("a\nb")).toBe("A value is one line.");
    expect(valueProblem("a\rb")).toBe("A value is one line.");
  });
});

describe("DETAIL_TEXT", () => {
  it("quotes names with curly quotes", () => {
    expect(DETAIL_TEXT.taken("GitHub")).toBe(
      "\u201CGitHub\u201D is already in the list.",
    );
    expect(DETAIL_TEXT.gone("GitHub")).toBe(
      "\u201CGitHub\u201D is no longer in your sheet.",
    );
  });

  it("names the limits it enforces", () => {
    expect(DETAIL_TEXT.nameTooLong).toContain(String(DETAIL_LIMITS.name));
    expect(DETAIL_TEXT.valueTooLong).toContain(String(DETAIL_LIMITS.value));
  });
});
