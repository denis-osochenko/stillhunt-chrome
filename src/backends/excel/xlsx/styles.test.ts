import { describe, expect, it } from "vitest";
import { workbookPackage } from "@@/test/fakes/excel/workbook";
import { Book } from "./book";

const THEME = `<theme><themeElements><clrScheme>${[
  '<dk1><sysClr val="windowText" lastClr="000000"/></dk1>',
  '<lt1><sysClr val="window" lastClr="FFFFFF"/></lt1>',
  ...["111111", "222222", "333333", "444444", "555555", "666666"].map(
    (c, i) => `<a${i}><srgbClr val="${c}"/></a${i}>`,
  ),
  ...["777777", "888888", "999999", "AAAAAA"].map(
    (c, i) => `<b${i}><srgbClr val="${c}"/></b${i}>`,
  ),
].join("")}</clrScheme></themeElements></theme>`;

const solid = (colour: string): string =>
  `<fill><patternFill patternType="solid"><fgColor ${colour}/></patternFill></fill>`;

const STYLES = `<numFmts count="1"><numFmt numFmtId="170" formatCode="dd/mm/yy"/></numFmts><fonts><font><sz val="10"/></font></fonts><fills><fill><patternFill patternType="none"/></fill>${solid('rgb="FF00FF00"')}${solid('theme="4"')}${solid('indexed="2"')}${solid('rgb="FFFFFFFF"')}</fills><borders><border/></borders><cellXfs>${[
  ...[0, 1, 2, 3, 4].map((f) => `<xf numFmtId="0" fillId="${f}"/>`),
  '<xf numFmtId="14"/>',
  '<xf numFmtId="170"/>',
].join(
  "",
)}</cellXfs><dxfs><dxf><fill><patternFill><bgColor rgb="FFAABBCC"/></patternFill></fill></dxf><dxf/></dxfs><colors><indexedColors><rgbColor rgb="00000000"/><rgbColor rgb="00000000"/><rgbColor rgb="00123456"/></indexedColors></colors><extLst/>`;

const open = (styles?: string): Book =>
  new Book(
    workbookPackage({
      sheets: [{ title: "Tracker" }],
      ...(styles === undefined
        ? {}
        : {
            styles,
            parts: { "xl/theme.xml": ["x", THEME] },
            rels: { t: ["theme", "theme.xml"] },
          }),
    }),
  );
const xml = (b: Book): string => b.pkg.text("xl/styles.xml") ?? "";

describe("Styles", () => {
  it("reads fills given as a colour, by theme and from the workbook's own palette", () => {
    const { styles } = open(STYLES);
    expect([0, 1, 2, 3, 4].map((s) => styles.fill(s))).toEqual([
      null,
      "#00FF00",
      "#333333",
      "#123456",
      null, // white
    ]);
    expect(styles.ruleFill(0)).toBe("#AABBCC");
    expect(styles.ruleFill(1)).toBeNull();
  });

  it("keeps a date format the cell has and adds ours otherwise", () => {
    const book = open(STYLES);
    expect(book.styles.asDate(5)).toBe(5);
    expect(book.styles.asDate(6)).toBe(6);
    expect(book.styles.asDate(1)).toBe(7);
    expect(book.styles.asDate(1)).toBe(7); // the same one again
    expect(book.styles.numberFormat(7)).toBe("yyyy-mm-dd");
    expect(book.styles.fill(7)).toBe("#00FF00");
    expect(xml(book)).toContain(
      '<numFmt numFmtId="171" formatCode="yyyy-mm-dd"/>',
    );
  });

  it("adds a list the style sheet lacks in the place the format asks for", () => {
    const book = open("<fonts><font/></fonts><cellXfs><xf/></cellXfs>");
    book.styles.ruleFormat("#D9EAD3");
    book.styles.withFill(0, "#D9EAD3");
    expect(xml(book)).toMatch(
      /<fonts>.*<\/fonts><fills count="3">.*<\/fills><borders count="1">.*<\/borders><cellXfs count="2">.*<\/cellXfs><dxfs count="1">.*<\/dxfs><\/styleSheet>$/,
    );
  });

  it.each(["", '<fonts count="0"/><fills/><borders/><cellXfs/>'])(
    "cells without a style keep their look when a list has no entries: %s",
    (styles) => {
      const book = open(styles);
      const header = book.styles.header();
      expect(header).toBeGreaterThan(0);
      expect(book.styles.fill(header)).toBe("#F1F3F4");
      expect(book.styles.fill(0)).toBeNull();
      const root = book.pkg.root("xl/styles.xml");
      const list = (name: string) => root.first(name)?.elements() ?? [];
      expect(list("fonts")[0]?.first("b")).toBeUndefined();
      expect(list("borders")[0]?.first("bottom")?.attr("style")).toBe(
        undefined,
      );
      expect(
        list("fills")
          .slice(0, 2)
          .map((f) => f.first("patternFill")?.attr("patternType")),
      ).toEqual(["none", "gray125"]);
      expect(list("cellXfs")[0]?.attr("fontId")).toBe("0");
    },
  );

  it("reads a workbook without formats untouched, and makes a style sheet for the first one", () => {
    const book = open();
    expect(book.styles.numberFormat(0)).toBe("General");
    expect(book.styles.fill(0)).toBeNull();
    expect(book.pkg.has("xl/styles.xml")).toBe(false);
    const header = book.styles.header();
    expect(book.styles.fill(header)).toBe("#F1F3F4");
    expect(book.styles.header()).toBe(header);
    expect(book.partOf("styles")).toBe("xl/styles.xml");
  });
});
