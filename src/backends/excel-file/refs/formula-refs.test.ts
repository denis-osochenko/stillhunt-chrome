import { describe, expect, it } from "vitest";
import { MAX_ROW } from "./a1";
import { RowMap } from "./row-map";
import {
  PartialRefError,
  mapFormula,
  shiftFormula,
  touches,
  type RefScope,
} from "./formula-refs";
import { partsOf, workbookParts, zipOf } from "@@/test/helpers/xlsx";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { Workbook } from "../book/workbook";
import { checkRows, moveRows } from "./move-refs";

const home: RefScope = {
  main: "Tracker",
  home: "Tracker",
  tabs: ["Settings", "Tracker", "Other"],
};
/** Plain insert of one row at row 2: old row r moves to r + 1 (rows 2..5). */
const insert = new RowMap(5, true);
/** Insert, then old rows 2..5 become 2, 3, the new row, 4, 5. */
const reorder = new RowMap(5, true, [1, 2, 0, 3, 4]);

/** Why a formula is refused, or null when it is mapped. */
function refusal(
  formula: string,
  scope: RefScope = home,
  map: RowMap = insert,
  base?: { from: number; to: number } | "name",
): string | null {
  try {
    mapFormula(formula, scope, map, base);
    return null;
  } catch (e) {
    if (e instanceof PartialRefError) return e.why;
    throw e;
  }
}

describe("mapFormula: one cell in the main tab", () => {
  it.each([
    ["B5", "B6"],
    ["$B$5", "$B$6"],
    ["$B5", "$B6"],
    ["B$5", "B$6"],
    ["B2", "B3"],
    ["B1", "B1"],
    ["B9", "B10"],
    ["XFD5", "XFD6"],
    ["Tracker!B5", "Tracker!B6"],
    ["'Tracker'!B5", "'Tracker'!B6"],
    ["tracker!B5", "tracker!B6"],
    ["B5#", "B6#"],
    ["LOG10(B5)", "LOG10(B6)"],
    ["SUM(B5,C5)", "SUM(B6,C6)"],
    ["B5-B5*2", "B6-B6*2"],
    ["1.5E+3*B5", "1.5E+3*B6"],
  ])("maps %s to %s", (f, out) => {
    expect(mapFormula(f, home, insert)).toBe(out);
  });

  it("uses the reordered place of a job row", () => {
    expect(mapFormula("B4", home, reorder)).toBe("B5");
    expect(mapFormula("B2+B4", home, reorder)).toBe("B2+B5");
    expect(mapFormula("B6", home, reorder)).toBe("B7");
  });

  it("returns the same string when no row changes", () => {
    const f = 'IF(B1="x",$A$1,C1)&D1';
    expect(mapFormula(f, home, insert)).toBe(f);
  });

  it("leaves a formula with no references alone", () => {
    expect(mapFormula("TRUE()", home, insert)).toBe("TRUE()");
    expect(mapFormula('""', home, insert)).toBe('""');
  });
});

describe("mapFormula: two ends", () => {
  it.each([
    ["SUM(B2:B5)", "SUM(B2:B6)"],
    ["SUM(B2:B9)", "SUM(B2:B10)"],
    ["$B$2:$B$5", "$B$2:$B$6"],
    ["Tracker!B2:B9", "Tracker!B2:B10"],
    ["Tracker!B2:Tracker!B9", "Tracker!B2:Tracker!B10"],
    ["'Tracker'!$B$2:$B$9", "'Tracker'!$B$2:$B$10"],
    ["B:B", "B:B"],
    ["$A:$C", "$A:$C"],
    ["2:5", "2:6"],
    ["$2:$5", "$2:$6"],
    ["A2:A", "A2:A"],
    ["A10:A", "A11:A"],
    ["B2 : B9", "B2 : B10"],
    ["B2:  B9", "B2:  B10"],
    ["B6:B9", "B7:B10"],
  ])("maps %s to %s", (f, out) => {
    expect(mapFormula(f, home, insert)).toBe(out);
  });

  it("keeps a reversed range reversed after mapping", () => {
    expect(mapFormula("B9:B2", home, insert)).toBe("B10:B2");
  });

  it("maps a range over the job rows of a reordered tab to its new span", () => {
    expect(mapFormula("B2:B5", home, reorder)).toBe("B2:B6");
  });

  it.each(["SUM(B3:B5)", "B4:B9", "B2:B4", "2:3", "$B$3:$B$9"])(
    "refuses %s as partial",
    (f) => {
      expect(refusal(f)).toBe("partial");
    },
  );

  it("refuses a range whose other end is not a reference", () => {
    expect(refusal("B2:INDEX(B1,1)")).toBe("partial");
    expect(refusal("Tracker!B2:INDEX(B1,1)")).toBe("partial");
    expect(refusal("A1:B2:C3")).toBe("partial");
  });

  it("refuses a range that mixes a column end with a row end", () => {
    expect(refusal("B2:5")).toBe("partial");
  });

  it("maps absolute ends of a range on the main tab from another tab", () => {
    const other: RefScope = { main: "Tracker", home: "Other", tabs: home.tabs };
    expect(mapFormula("Tracker!$B$2:$B$9", other, insert, "name")).toBe(
      "Tracker!$B$2:$B$10",
    );
  });
});

describe("mapFormula: text and names that look like references", () => {
  it.each([
    '"B5"',
    '"""B5"""',
    '"Tracker!B5"',
    'N("stillhunt:v1")=0',
    "Other!B5",
    "'Other sheet'!B5",
    "[1]Tracker!B5",
    "'[Book.xlsx]Tracker'!B5",
    "Table1[Col]",
    "Table1[[#This Row],[Col]]",
    "AB1[Col]",
    "Rate_B5",
    "B5x",
    "x.B5",
    "#REF!",
    "Tracker!#REF!",
    "#N/A",
    "B1048577",
    "XFE5",
    "ZZZ5",
    "TRUE",
  ])("leaves %s alone", (f) => {
    expect(mapFormula(f, home, insert)).toBe(f);
  });

  it("does not map a sheet name that looks like a cell", () => {
    const scope: RefScope = {
      main: "B5",
      home: "Other",
      tabs: ["B5", "Other"],
    };
    expect(mapFormula("'B5'!$B$5", scope, insert)).toBe("'B5'!$B$6");
    expect(mapFormula("Other!B5", scope, insert)).toBe("Other!B5");
  });

  it("maps a formula that mixes text, names and job references", () => {
    expect(
      mapFormula('IF(Rate_B5="B5",Table1[Col],B5)&Tracker!B2', home, insert),
    ).toBe('IF(Rate_B5="B5",Table1[Col],B6)&Tracker!B3');
  });

  it("refuses an unterminated string", () => {
    expect(() => mapFormula('"B5', home, insert)).toThrow(Error);
    expect(() => mapFormula("'Tracker!B5", home, insert)).toThrow(Error);
  });
});

describe("mapFormula: names with the tab's own name", () => {
  it("maps a tab whose name has a quote inside", () => {
    const scope: RefScope = {
      main: "My 'jobs'",
      home: "Settings",
      tabs: ["Settings", "My 'jobs'"],
    };
    expect(mapFormula("'My ''jobs'''!$B$5", scope, insert)).toBe(
      "'My ''jobs'''!$B$6",
    );
  });

  it("compares tab names without case", () => {
    expect(mapFormula("TRACKER!B5", home, insert)).toBe("TRACKER!B6");
  });

  it("maps an unnamed reference only on the main tab", () => {
    const other: RefScope = { ...home, home: "Other" };
    expect(mapFormula("B5", other, insert)).toBe("B5");
    expect(mapFormula("Other!B5+Tracker!$B$5", other, insert)).toBe(
      "Other!B5+Tracker!$B$6",
    );
  });
});

describe("mapFormula: several tabs", () => {
  it("refuses a reference over several tabs when the main tab lies between", () => {
    const scope: RefScope = {
      main: "Tracker",
      home: "Settings",
      tabs: ["Settings", "Tracker", "Other"],
    };
    expect(refusal("Settings:Other!B5", scope)).toBe("tabs");
    expect(refusal("Settings:Tracker!B5", scope)).toBe("tabs");
    expect(refusal("Tracker:Other!B5", scope)).toBe("tabs");
    expect(refusal("'Tracker':'Other'!B5", scope)).toBe("tabs");
  });

  it("names the main tab among three tabs in a row", () => {
    const tabs = ["One", "Two", "Three"];
    const scope: RefScope = { main: "Two", home: "One", tabs };
    expect(refusal("One:Three!B5", scope)).toBe("tabs");
    expect(refusal("Three:One!B5", scope)).toBe("tabs");
    expect(refusal("One:Two!B5", scope)).toBe("tabs");
  });

  it("leaves a reference over tabs that do not include the main tab alone", () => {
    const tabs = ["One", "Two", "Three"];
    const scope: RefScope = { main: "Tracker", home: "One", tabs };
    expect(mapFormula("Two:Three!B5", scope, insert)).toBe("Two:Three!B5");
  });

  it("refuses a range whose ends sit on different tabs when one is the main tab", () => {
    expect(refusal("Tracker!B2:Other!B9")).toBe("tabs");
    expect(refusal("Other!B2:Tracker!B9")).toBe("tabs");
  });

  it("leaves a range whose ends are both on other tabs alone", () => {
    expect(mapFormula("Other!B2:Settings!B9", home, insert)).toBe(
      "Other!B2:Settings!B9",
    );
  });

  it("keeps the rest of a formula after a refused range on another tab", () => {
    expect(mapFormula("Other!B2:INDEX(Tracker!B5,1)", home, insert)).toBe(
      "Other!B2:INDEX(Tracker!B6,1)",
    );
  });
});

describe("mapFormula: formulas on another tab", () => {
  const other: RefScope = { main: "Tracker", home: "Other", tabs: home.tabs };
  const base = { from: 2, to: 3 };

  it("maps a cell formula's reference to the main tab like one on the main tab", () => {
    expect(mapFormula("Tracker!B5", other, insert)).toBe("Tracker!B6");
    expect(mapFormula("SUM(Tracker!B2:B9)", other, insert)).toBe(
      "SUM(Tracker!B2:B10)",
    );
    expect(mapFormula("Tracker!$B$5", other, insert)).toBe("Tracker!$B$6");
  });

  it("maps the same references through a reorder", () => {
    expect(mapFormula("Tracker!B4", other, reorder)).toBe("Tracker!B5");
    expect(mapFormula("SUM(Tracker!B2:B5)", other, reorder)).toBe(
      "SUM(Tracker!B2:B6)",
    );
    expect(mapFormula("Tracker!B6", other, reorder)).toBe("Tracker!B7");
  });

  it("refuses a relative row in a reference to the main tab when a base is given", () => {
    expect(refusal("Tracker!$B5", other, insert, base)).toBe("relative");
    expect(refusal("Tracker!B5", other, insert, base)).toBe("relative");
    expect(refusal("Tracker!$B$2:B9", other, insert, base)).toBe("relative");
  });

  it("maps an absolute row in a reference to the main tab when a base is given", () => {
    expect(mapFormula("Tracker!$B$5", other, insert, base)).toBe(
      "Tracker!$B$6",
    );
    expect(mapFormula("Tracker!$B$2:$B$9", other, insert, base)).toBe(
      "Tracker!$B$2:$B$10",
    );
  });

  it("leaves relative references to its own tab alone", () => {
    expect(mapFormula("B5+$B5", other, insert)).toBe("B5+$B5");
    expect(mapFormula("B5+$B5", other, insert, base)).toBe("B5+$B5");
  });

  it("refuses a relative row for a defined name", () => {
    expect(refusal("B5", home, insert, "name")).toBe("relative");
    expect(refusal("$B5", home, insert, "name")).toBe("relative");
    expect(mapFormula("$B$5", home, insert, "name")).toBe("$B$6");
  });
});

describe("mapFormula: base of a colour rule or validation", () => {
  // The area starts at row 2 before the change and at row 3 after it: delta 1.
  const base = { from: 2, to: 3 };

  it("moves a relative row by the change of the area's first row", () => {
    expect(mapFormula("$G2", home, insert, base)).toBe("$G3");
    expect(mapFormula("$G5", home, insert, base)).toBe("$G6");
    expect(mapFormula("G2*2", home, insert, base)).toBe("G3*2");
  });

  it("maps an absolute row as usual", () => {
    expect(mapFormula("$G$5", home, insert, base)).toBe("$G$6");
    expect(mapFormula("$G$2", home, insert, base)).toBe("$G$3");
  });

  it("moves a range whose ends are both relative", () => {
    expect(mapFormula("G2:G5", home, insert, base)).toBe("G3:G6");
  });

  it("maps a range whose ends are both absolute as usual", () => {
    expect(mapFormula("$G$2:$G$9", home, insert, base)).toBe("$G$2:$G$10");
    expect(mapFormula("$G$2:$G$5", home, insert, base)).toBe("$G$2:$G$6");
  });

  it("keeps an absolute end on row 1 or 2 and moves the relative end", () => {
    expect(mapFormula("$G$2:G5", home, insert, base)).toBe("$G$2:G6");
    expect(mapFormula("$G$1:G5", home, insert, base)).toBe("$G$1:G6");
    expect(mapFormula("G5:$G$2", home, insert, base)).toBe("G6:$G$2");
  });

  it("refuses a mixed range whose absolute end is below row 2", () => {
    expect(refusal("$G$5:G6", home, insert, base)).toBe("partial");
    expect(refusal("G6:$G$9", home, insert, base)).toBe("partial");
  });

  it("refuses a relative row in a range that is not on the main tab's row", () => {
    expect(refusal("G2:INDEX(G1)", home, insert, base)).toBe("partial");
  });

  it("refuses a relative row that would leave the grid", () => {
    expect(mapFormula("$G2", home, insert, { from: 2, to: 1 })).toBe("$G1");
    expect(refusal("$G1", home, insert, { from: 1, to: 0 })).toBe("partial");
  });
});

describe("mapFormula: refusals are PartialRefError", () => {
  it("throws PartialRefError, not a plain error, for a partial range", () => {
    expect(() => mapFormula("B3:B5", home, insert)).toThrow(PartialRefError);
  });
});

describe("shiftFormula", () => {
  it("moves relative cells and leaves absolute ones", () => {
    expect(shiftFormula("B5", 1, 0)).toBe("B6");
    expect(shiftFormula("$B5", 1, 0)).toBe("$B6");
    expect(shiftFormula("B$5", 1, 0)).toBe("B$5");
    expect(shiftFormula("$B$5", 1, 0)).toBe("$B$5");
    expect(shiftFormula("A1+$A$1", 1, 1)).toBe("B2+$A$1");
  });

  it("moves both ends of a range, with or without a tab name", () => {
    expect(shiftFormula("B5:B9", 1, 0)).toBe("B6:B10");
    expect(shiftFormula("Tracker!B5", 1, 0)).toBe("Tracker!B6");
    expect(shiftFormula("Tracker!B5:Tracker!B9", 1, 0)).toBe(
      "Tracker!B6:Tracker!B10",
    );
    expect(shiftFormula("'Other sheet'!B5", 1, 0)).toBe("'Other sheet'!B6");
  });

  it("moves whole columns and whole rows by their own axis only", () => {
    expect(shiftFormula("B:B", 5, 0)).toBe("B:B");
    expect(shiftFormula("B:B", 0, 1)).toBe("C:C");
    expect(shiftFormula("$B:$B", 0, 1)).toBe("$B:$B");
    expect(shiftFormula("2:5", 1, 0)).toBe("3:6");
    expect(shiftFormula("$2:$5", 1, 0)).toBe("$2:$5");
  });

  it("moves a function's arguments and not its name", () => {
    expect(shiftFormula("LOG10(B5)", 0, 1)).toBe("LOG10(C5)");
  });

  it("leaves text, names, structured and external references alone", () => {
    const f =
      "\"B5\"&Rate_B5&Table1[Col]&[1]Tracker!B5&'[Book.xlsx]Tracker'!B5";
    expect(shiftFormula(f, 1, 1)).toBe(f);
  });

  it("returns the same string when nothing moves", () => {
    expect(shiftFormula("SUM($A$1,B:B)", 0, 0)).toBe("SUM($A$1,B:B)");
  });

  it("writes #REF! for a reference that leaves the grid", () => {
    expect(shiftFormula("B1048576", 1, 0)).toBe("#REF!");
    expect(shiftFormula("A1", 0, -1)).toBe("#REF!");
    expect(shiftFormula("A1:B2", -1, 0)).toBe("#REF!");
    expect(shiftFormula("Tracker!A1:A2", -1, 0)).toBe("Tracker!#REF!");
    expect(shiftFormula("B1048576#", 1, 0)).toBe("#REF!");
  });

  it("keeps the spill mark of a moved reference", () => {
    expect(shiftFormula("B5#", 1, 0)).toBe("B6#");
  });

  it("keeps the grid's last row when it is absolute", () => {
    expect(shiftFormula(`$B$${MAX_ROW}`, 1, 0)).toBe(`$B$${MAX_ROW}`);
  });
});

describe("touches", () => {
  it("is true for a reference to the main tab only", () => {
    expect(touches("Tracker!B2*2", home)).toBe(true);
    expect(touches("B2*2", home)).toBe(true);
    expect(touches("Other!B2*2", home)).toBe(false);
    expect(touches("Other!B2*2", { ...home, home: "Other" })).toBe(false);
    expect(touches("SUM(Other!B2:Tracker!B2)", home)).toBe(true);
  });
});

describe("mapFormula: follow modes", () => {
  it("keeps a span that covers only some job rows when asked to", () => {
    expect(
      mapFormula("Tracker!$A$3:$A$4", home, insert, undefined, "keep"),
    ).toBe("Tracker!$A$3:$A$4");
  });

  it("follows the filter span to the last job row", () => {
    expect(
      mapFormula("Tracker!$A$1:$C$3", home, insert, undefined, "filter"),
    ).toBe("Tracker!$A$1:$C$6");
  });
});

type Parts = Record<string, string>;

const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function sheet(rows: string): string {
  return (
    DECL +
    `<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetData>${rows}</sheetData></worksheet>`
  );
}

/** A header, then one job row per name; column I holds COUNTA over the job's own row. */
function jobs(names: string[], formula = (r: number) => `COUNTA(A${r}:H${r})`) {
  const header =
    '<row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c></row>';
  const rows = names.map(
    (n, i) =>
      `<row r="${i + 2}"><c r="A${i + 2}" t="inlineStr"><is><t>${n}</t></is></c>` +
      `<c r="I${i + 2}"><f>${formula(i + 2)}</f><v>1</v></c></row>`,
  );
  return header + rows.join("");
}

function fixture(
  tracker: string,
  other = '<row r="1"><c r="A1"><v>1</v></c></row>',
): Parts {
  return {
    ...workbookParts({
      sheets: [
        { title: "Tracker", rows: [] },
        { title: "Other", rows: [["x"]] },
      ],
    }),
    "xl/worksheets/sheet1.xml": sheet(tracker),
    "xl/worksheets/sheet2.xml": sheet(other),
  };
}

async function moved(parts: Parts, map: RowMap): Promise<Parts> {
  const book = await Workbook.open(await zipOf(parts));
  moveRows(book, map);
  return partsOf(await book.save());
}

async function workbookRefusal(parts: Parts): Promise<string | null> {
  const book = await Workbook.open(await zipOf(parts));
  try {
    checkRows(book);
    return null;
  } catch (e) {
    if (e instanceof TrackerError) return e.message;
    throw e;
  }
}

const UNSUPPORTED = (what: string) =>
  `it contains ${what}, which ${PRODUCT_NAME} can't keep safely`;

const TABS = ["Tracker", "Other"];

function scope(home: string, row?: number): RefScope {
  return {
    main: "Tracker",
    home,
    tabs: TABS,
    ...(row === undefined ? {} : { row }),
  };
}

describe("moveRows: a range inside one job row follows the row", () => {
  it("moves COUNTA over its own row through an insert", async () => {
    const out = await moved(
      fixture(jobs(["Ann", "Bob", "Cy"])),
      new RowMap(4, true),
    );
    expect(out["xl/worksheets/sheet1.xml"]).toContain("<f>COUNTA(A4:H4)</f>");
  });

  it("moves COUNTA over its own row through a reorder", async () => {
    const out = await moved(
      fixture(jobs(["Ann", "Bob", "Cy"])),
      new RowMap(4, false, [2, 0, 1]),
    );
    // Bob (row 3) goes to row 4; his formula keeps its own row.
    expect(out["xl/worksheets/sheet1.xml"]).toContain(
      '<c r="I4"><f>COUNTA(A4:H4)</f>',
    );
  });

  it("follows the row of a formula in the one job when a second job is added", async () => {
    const out = await moved(fixture(jobs(["Ann"])), new RowMap(2, true));
    expect(out["xl/worksheets/sheet1.xml"]).toContain(
      '<c r="I3"><f>COUNTA(A3:H3)</f>',
    );
  });

  it("grows a one-job range on another tab, as before", async () => {
    const other =
      '<row r="1"><c r="A1"><f>COUNTA(Tracker!A2:H2)</f><v>1</v></c></row>';
    const out = await moved(fixture(jobs(["Ann"]), other), new RowMap(2, true));
    expect(out["xl/worksheets/sheet2.xml"]).toContain(
      "<f>COUNTA(Tracker!A2:H3)</f>",
    );
  });

  it("refuses a range over some of four job rows", async () => {
    const tracker = jobs(["A", "B", "C", "D"], () => "SUM(A2:A3)");
    expect(await workbookRefusal(fixture(tracker))).toBe(
      UNSUPPORTED(
        "a formula in Tracker!I2 that uses only some of the job rows",
      ),
    );
  });
});

describe("mapFormula: one-row ranges and whole rows", () => {
  it("maps a range in one job row with several jobs to that row", () => {
    expect(
      mapFormula("Tracker!$B$3:$F$3", scope("Other"), new RowMap(4, true)),
    ).toBe("Tracker!$B$4:$F$4");
  });

  it("maps a whole-row reference of a job row to its new row", () => {
    expect(
      mapFormula("SUM(3:3)", scope("Tracker", 9), new RowMap(4, true)),
    ).toBe("SUM(4:4)");
  });

  it("keeps the header row range as it is", () => {
    expect(
      mapFormula("COUNTA(A1:H1)", scope("Tracker", 2), new RowMap(4, true)),
    ).toBe("COUNTA(A1:H1)");
  });

  it("maps a one-job range to its row when the formula sits in that row", () => {
    expect(
      mapFormula("COUNTA(A2:H2)", scope("Tracker", 2), new RowMap(2, true)),
    ).toBe("COUNTA(A3:H3)");
  });

  it("maps a one-job range over the whole list when the formula is elsewhere", () => {
    expect(
      mapFormula("COUNTA(A2:H2)", scope("Tracker", 7), new RowMap(2, true)),
    ).toBe("COUNTA(A2:H3)");
  });
});
