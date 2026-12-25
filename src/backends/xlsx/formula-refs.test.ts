import { describe, expect, it } from "vitest";
import {
  formulaRefs as allRefs,
  mapRefRows,
  nameRefs,
  shiftFormula,
  type FormulaRef,
  type RefArea,
} from "./formula-refs";

const area = (
  r1: number | null,
  c1: number | null,
  r2: number | null = r1,
  c2: number | null = c1,
): RefArea => ({ r1, c1, r2, c2 });
/** Which of the two rows carry a "$". */
const fixed = (r1 = false, r2 = r1): FormulaRef["fixed"] => ({ r1, r2 });
type Plain = Omit<FormulaRef, "range" | "anchor">;
/** Without how the reference is used, which has its own tests. */
const formulaRefs = (f: string): Plain[] =>
  allRefs(f).map(({ sheet, kind, area, fixed }) => ({
    sheet,
    kind,
    area,
    fixed,
  }));
const own = (a: RefArea, f = fixed()): Plain => ({
  sheet: null,
  kind: "area",
  area: a,
  fixed: f,
});
const on = (
  sheet: string,
  a: RefArea,
  kind: FormulaRef["kind"] = "area",
): Plain => ({ sheet, kind, area: a, fixed: fixed() });

const down10 = (f: string): string =>
  mapRefRows(f, (r) =>
    r.area.r1 === null || r.area.r2 === null
      ? null
      : { r1: r.area.r1 + 10, r2: r.area.r2 + 10 },
  );

describe("formula-refs: reading", () => {
  it.each([
    ["OFFSET(Jobs!$C$2,0,0,9,1)", ["range"]],
    ["offset( 'My jobs'!C2 ,1,0)", ["range"]],
    ["Jobs!$C$2:INDEX(Jobs!$C:$C,9)", ["range", null]],
    ["INDEX(C:C,2) : C9", [null, "range"]],
    ["ROW()-ROW($A$2)", ["row"]],
    ["ROWS(A2)+MYOFFSET(A3)+SUM(A4,A5)", [null, null, null, null]],
    ["OFFSET(A2:A4,1,0)", [null]],
  ])("formula-refs tells places from cells in %s", (f, want) => {
    expect(allRefs(f).map((r) => r.anchor)).toEqual(want);
  });

  it("formula-refs reads a range written with spaces, and one over a single cell", () => {
    expect(allRefs("SUM(D2 : D4)")).toMatchObject([
      { area: area(2, 4, 4, 4), range: true },
    ]);
    expect(allRefs("D2:D2+D2").map((r) => r.range)).toEqual([true, false]);
    expect(down10("D2 : D4")).toBe("D12 : D14");
  });

  it("formula-refs reads cells and ranges in order, with or without =", () => {
    const want = [own(area(1, 1)), own(area(2, 2, 3, 3))];
    expect(formulaRefs("A1+B2:C3")).toEqual(want);
    expect(formulaRefs("=A1+B2:C3")).toEqual(want);
  });

  it("formula-refs skips strings with doubled quotes", () => {
    expect(formulaRefs('"A1 ""B2"""&C3')).toEqual([own(area(3, 3))]);
  });

  it("formula-refs unquotes sheet names with doubled apostrophes", () => {
    expect(formulaRefs("'It''s'!A1")).toEqual([on("It's", area(1, 1))]);
  });

  it("formula-refs reads unquoted Unicode sheet names", () => {
    expect(formulaRefs("Лист1!A1+Übersicht!B2")).toEqual([
      on("Лист1", area(1, 1)),
      on("Übersicht", area(2, 2)),
    ]);
  });

  it.each(["LOG10(5)", "DAYS360(1,2)", "ATAN2(1,2)", "_xlfn.T.DIST.2T(1,2)"])(
    "formula-refs takes %s for a function, not a cell",
    (f) => {
      expect(formulaRefs(f)).toEqual([]);
    },
  );

  it("formula-refs takes a name followed by ! for a sheet", () => {
    expect(formulaRefs("AB12!C3")).toEqual([on("AB12", area(3, 3))]);
  });

  it.each(["Rate_2024", "Q1.total", "tax2024x", "\\foo", "_xlpm.a1"])(
    "formula-refs takes %s for a name",
    (f) => {
      expect(formulaRefs(`${f}+1`)).toEqual([]);
    },
  );

  it("formula-refs takes TAX2024 for a cell", () => {
    // T=20, A=1, X=24
    expect(formulaRefs("TAX2024")).toEqual([
      own(area(2024, 20 * 676 + 1 * 26 + 24)),
    ]);
  });

  it("formula-refs stops at XFD and row 1048576", () => {
    expect(formulaRefs("XFD1048576")).toEqual([own(area(1048576, 16384))]);
    expect(formulaRefs("XFE1+A1048577+A0+XFE:XFE+1048577:1048577")).toEqual([]);
  });

  it("formula-refs skips structured references", () => {
    expect(
      formulaRefs("Table1[[#This Row],[Status]]&Table1[A1]&[@B2]+C3"),
    ).toEqual([own(area(3, 3))]);
  });

  it("formula-refs skips quoted and nested brackets in structured references", () => {
    expect(formulaRefs("Table1[[a'[b]:[c']]]+Table1['[A1]+C3")).toEqual([
      own(area(3, 3)),
    ]);
  });

  it("formula-refs keeps error values", () => {
    const f = "#REF!+#N/A+Sheet1!#REF!+#DIV/0!+#NAME?";
    expect(formulaRefs(f)).toEqual([]);
    expect(down10(f)).toBe(f);
  });

  it("formula-refs leaves the cells of a deleted sheet alone", () => {
    expect(formulaRefs("#REF!A1+#REF!B2:C3+D4")).toEqual([own(area(4, 4))]);
  });

  it("formula-refs skips array constants", () => {
    expect(formulaRefs('{1,"A1}";2,3}+B2')).toEqual([own(area(2, 2))]);
  });

  it("formula-refs reads $ marks, whole rows and whole columns", () => {
    expect(formulaRefs("$A$1,A$1:B7,$3:$5,B:$C")).toEqual([
      own(area(1, 1), fixed(true)),
      own(area(1, 1, 7, 2), fixed(true, false)),
      own(area(3, null, 5, null), fixed(true)),
      own(area(null, 2, null, 3)),
    ]);
  });

  it.each([
    ["$A$1", fixed(true)],
    ["$A1", fixed(false)],
    ["A$1", fixed(true)],
    ["A$1:B7", fixed(true, false)],
    ["$3:5", fixed(true, false)],
    ["3:$5", fixed(false, true)],
    ["B$7:A2", fixed(false, true)],
    ["B7:A$2", fixed(true, false)],
    ["$7:3", fixed(false, true)],
    ["B$5:F5", fixed(true, false)],
    ["$B:$C", fixed(false)],
    ["Sheet1!A1:Sheet1!B$2", fixed(false, true)],
  ])("formula-refs says which rows of %s are fixed", (f, want) => {
    expect(formulaRefs(f)[0]?.fixed).toEqual(want);
  });

  it("formula-refs normalises a reversed range", () => {
    expect(formulaRefs("B7:A2")).toEqual([own(area(2, 1, 7, 2))]);
  });

  it.each(["Sheet1!A1:B2", "Sheet1!A1:Sheet1!B2", "'Sheet1'!A1:sheet1!B2"])(
    "formula-refs reads %s as one reference",
    (f) => {
      expect(formulaRefs(f)).toEqual([on("Sheet1", area(1, 1, 2, 2))]);
    },
  );

  it("formula-refs keeps two sheets apart around a range operator", () => {
    expect(formulaRefs("Sheet1!A1:Sheet2!B2")).toEqual([
      on("Sheet1", area(1, 1)),
      on("Sheet2", area(2, 2)),
    ]);
  });

  it("formula-refs reads a range operator between a cell and a function", () => {
    expect(formulaRefs("A1:INDEX(B:B,3)")).toEqual([
      own(area(1, 1)),
      own(area(null, 2)),
    ]);
  });

  it("formula-refs reads the anchor of a spill reference", () => {
    expect(formulaRefs("SUM(A1#)+#REF!")).toEqual([own(area(1, 1))]);
  });

  it("formula-refs reads both sides of an intersection", () => {
    expect(formulaRefs("B2:D4 C:C")).toEqual([
      own(area(2, 2, 4, 4)),
      own(area(null, 3)),
    ]);
  });

  it("formula-refs does not take numbers for cells", () => {
    expect(formulaRefs("1E5+1.5E+3+2.5e-7+100")).toEqual([]);
  });

  it("formula-refs reads lower-case cells", () => {
    expect(formulaRefs("a1")).toEqual([own(area(1, 1))]);
  });

  it.each(["Sheet1:Sheet3!A1", "'Sheet1:Sheet3'!A1", "Q1:Q3!A1"])(
    "formula-refs marks %s as 3d",
    (f) => {
      expect(formulaRefs(f)).toEqual([
        on(f.slice(0, -3).replaceAll("'", ""), area(1, 1), "3d"),
      ]);
    },
  );

  it.each([
    ["[1]Sheet1!A1", "[1]Sheet1"],
    ["'[1]My Sheet'!A1", "[1]My Sheet"],
    ["'C:\\[Book.xlsx]Sheet1'!A1", "C:\\[Book.xlsx]Sheet1"],
    ["[1]Sheet1:Sheet3!A1", "[1]Sheet1:Sheet3"],
  ])("formula-refs marks %s as external", (f, sheet) => {
    expect(formulaRefs(f)).toEqual([on(sheet, area(1, 1), "external")]);
  });

  it("formula-refs finds nothing in external and sheet-scoped names", () => {
    expect(formulaRefs("[1]!Total+Sheet1!Total")).toEqual([]);
  });

  it("formula-refs survives unfinished text", () => {
    for (const f of ['"A1', "'A1", "[A1", "{A1", "#", "A1:", "Sheet1!"])
      expect(() => formulaRefs(f)).not.toThrow();
  });

  it("formula-refs reads 20000 formulas quickly", () => {
    const start = performance.now();
    for (let i = 1; i <= 20000; i++)
      formulaRefs(`IF($B${i}="x",SUM(C${i}:F${i}),Sheet2!A:A)`);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("formula-refs: mapRefRows", () => {
  it("formula-refs rewrites only row numbers and keeps the rest as written", () => {
    expect(down10("SUM( $a$1 , A$1:B7,$3:$5 ) & \"A1\" & 'My S'!c2")).toBe(
      "SUM( $a$11 , A$11:B17,$13:$15 ) & \"A1\" & 'My S'!c12",
    );
  });

  it("formula-refs writes a reversed range back in its own order", () => {
    expect(mapRefRows("B7:A2", () => ({ r1: 3, r2: 9 }))).toBe("B9:A3");
  });

  it("formula-refs rewrites both sides of a twice-qualified range", () => {
    expect(down10("Sheet1!A1:Sheet1!B2")).toBe("Sheet1!A11:Sheet1!B12");
  });

  it("formula-refs offers no 3d, external or whole-column reference to map", () => {
    const seen: FormulaRef[] = [];
    const f = "S1:S3!A1+[1]S!A1+B:C+D4";
    mapRefRows(f, (r) => {
      seen.push(r);
      return null;
    });
    expect(seen).toMatchObject([own(area(4, 4))]);
  });

  it("formula-refs leaves a reference when map returns null", () => {
    expect(mapRefRows("A1+B2", () => null)).toBe("A1+B2");
  });

  it("formula-refs refuses to give one cell two rows", () => {
    expect(() => mapRefRows("A1", () => ({ r1: 1, r2: 2 }))).toThrow();
  });
});

describe("formula-refs: shiftFormula", () => {
  it("formula-refs moves relative parts and keeps $ parts", () => {
    expect(shiftFormula('A1+$B2+C$3+$D$4&"A1"', 2, 1)).toBe(
      'B3+$B4+D$3+$D$4&"A1"',
    );
  });

  it("formula-refs shifts whole rows and columns on their own axis", () => {
    expect(shiftFormula("B:$C+3:$5", 2, 1)).toBe("C:$C+5:$5");
  });

  it("formula-refs shifts references to other sheets and workbooks", () => {
    expect(shiftFormula("'My S'!A1+[1]S!A1+S1:S3!A1", 1, 0)).toBe(
      "'My S'!A2+[1]S!A2+S1:S3!A2",
    );
  });

  it("formula-refs carries column letters past Z", () => {
    expect(shiftFormula("Z1+AZ1", 0, 1)).toBe("AA1+BA1");
  });

  it.each([
    ["A1", -1, 0, "#REF!"],
    ["A1", 0, -1, "#REF!"],
    ["XFD1048576", 1, 0, "#REF!"],
    ["XFD1", 0, 1, "#REF!"],
    ["SUM(Sheet1!A1:Sheet1!B2)", -1, 0, "SUM(Sheet1!#REF!)"],
    ["A:B", 0, -1, "#REF!"],
    ["1:2", -1, 0, "#REF!"],
  ])("formula-refs turns %s off the sheet into #REF!", (f, r, c, want) => {
    expect(shiftFormula(f, r, c)).toBe(want);
  });
});

describe("nameRefs", () => {
  const names = (f: string) =>
    nameRefs(f).map((r) => (r.spec === null ? r.name : [r.name, r.spec]));

  it("finds names and tables with their brackets", () => {
    expect(names("SUM(Pay)*Rate_2+SUM(Table1[Pay])")).toEqual([
      "Pay",
      "Rate_2",
      ["Table1", "[Pay]"],
    ]);
    expect(names("T[[#This Row],[a'[b]]/Löhne")).toEqual([
      ["T", "[[#This Row],[a'[b]]"],
      "Löhne",
    ]);
  });

  it("leaves out functions, tabs, texts, arrays and other workbooks", () => {
    expect(
      names(`IF(Jobs!Pay="Rate",'My tab'!Pay,{"x"})&[1]!Pay&[1]Jobs!Pay`),
    ).toEqual(["Pay", "Pay"]);
  });
});
