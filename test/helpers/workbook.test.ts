import { describe, expect, it } from "vitest";
import {
  buildXlsx,
  fixtureXlsx,
  packageProblems,
  parseXml,
  readParts,
  relsXml,
  sheetXml,
  workbookParts,
  type Parts,
} from "./workbook";

const good = (): Parts =>
  workbookParts({ sheets: { A: sheetXml([["x", 1]]), B: sheetXml([]) } });

const problemsAfter = (change: (p: Record<string, string>) => void) => {
  const parts = good() as Record<string, string>;
  change(parts);
  return packageProblems(buildXlsx(parts)).join("\n");
};

const edit =
  (part: string, from: string | RegExp, to: string) =>
  (p: Record<string, string>): void => {
    p[part] = (p[part] as string).replace(from, to);
  };

const SHEET = "xl/worksheets/sheet1.xml";

describe("workbook helper", () => {
  it("builds a package without problems and reads it back", () => {
    const bytes = buildXlsx(good());
    expect(packageProblems(bytes)).toEqual([]);
    expect(readParts(bytes)[SHEET]).toContain(">x</t>");
    expect(packageProblems(fixtureXlsx("tracker"))).toEqual([]);
  });

  it.each([
    [
      "a missing part",
      (p: Record<string, string>): void =>
        void Reflect.deleteProperty(p, SHEET),
      /missing xl\/worksheets\/sheet1.xml/,
    ],
    [
      "a part without a content type",
      (p: Record<string, string>): void => void (p["xl/thing.bin"] = "x"),
      /thing.bin has no content type/,
    ],
    [
      "a relationship target that is not there",
      (p: Record<string, string>): void =>
        void (p["xl/worksheets/_rels/sheet1.xml.rels"] = relsXml([
          ["rId1", "drawing", "../drawings/drawing1.xml"],
        ])),
      /missing xl\/drawings\/drawing1.xml/,
    ],
    [
      "rows out of order",
      edit(SHEET, "</sheetData>", '<row r="1"/></sheetData>'),
      /row 1 out of order/,
    ],
    ["cells out of order", edit(SHEET, 'r="B1"', 'r="A1"'), /cell A1 out/],
    ["a cell in the wrong row", edit(SHEET, 'r="B1"', 'r="B2"'), /B2 in row 1/],
    [
      "elements out of schema order",
      edit(
        SHEET,
        "<sheetData>",
        '<mergeCells><mergeCell ref="A1:B1"/></mergeCells><sheetData>',
      ),
      /sheetData out of order/,
    ],
    [
      "duplicate relationship ids",
      edit("xl/_rels/workbook.xml.rels", 'Id="rId2"', 'Id="rId1"'),
      /two rId1/,
    ],
    [
      "duplicate sheet names",
      edit("xl/workbook.xml", 'name="B"', 'name="a"'),
      /two sheets with name a/,
    ],
    ["a missing style", edit(SHEET, 'r="B1"', 'r="B1" s="9"'), /style 9/],
    ["broken XML", edit(SHEET, "</row>", ""), /sheet1.xml: .*closes/],
  ] as const)("finds %s", (_, change, expected) => {
    expect(problemsAfter(change)).toMatch(expected);
  });

  it("reads entities", () => {
    expect(parseXml('<a b="&amp;&#65;">&lt;</a>')).toMatchObject({
      attrs: { b: "&A" },
      text: "<",
    });
  });
});
