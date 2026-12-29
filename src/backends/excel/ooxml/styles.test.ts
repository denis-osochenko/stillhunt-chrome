import { describe, expect, it } from "vitest";
import { MAIN_NS, simpleXlsx } from "@@/test/helpers/xlsx";
import { Workbook } from "./workbook";
import { serializeXml } from "./xml";

const styles = (inner: string) =>
  `<styleSheet xmlns="${MAIN_NS}">${inner}</styleSheet>`;
const xf = (fill: number, numFmt = 0) =>
  `<xf numFmtId="${numFmt}" fontId="0" fillId="${fill}" borderId="0"/>`;
const solid = (colour: string) =>
  `<fill><patternFill patternType="solid"><fgColor ${colour}/><bgColor indexed="64"/></patternFill></fill>`;

async function open(stylesXml?: string, extra?: Record<string, string>) {
  const bytes = await simpleXlsx({
    sheets: [{ title: "A", rowsXml: "" }],
    ...(stylesXml === undefined ? {} : { stylesXml }),
    ...(extra ? { extra } : {}),
  });
  return Workbook.open(bytes);
}

/** A workbook whose style n is filled with `colours[n - 1]`. */
function filled(colours: string[], tail = "", extra?: Record<string, string>) {
  const none = '<fill><patternFill patternType="none"/></fill>';
  return open(
    styles(
      `<fills>${none}${colours.map(solid).join("")}</fills>` +
        `<cellXfs>${xf(0)}${colours.map((_, i) => xf(i + 1)).join("")}</cellXfs>${tail}`,
    ),
    extra,
  );
}

describe("fill", () => {
  it("resolves rgb and indexed colours, and takes white and automatic as none", async () => {
    const { styles: s } = await filled([
      'rgb="FF12ab34"',
      'indexed="10"',
      'rgb="FFFFFFFF"',
      'indexed="65"',
      'auto="1"',
    ]);
    expect([0, 1, 2, 3, 4, 5].map((i) => s.fill(i))).toEqual([
      null,
      "#12AB34",
      "#FF0000",
      null,
      null,
      null,
    ]);
  });

  it("uses the file's own indexed palette", async () => {
    const { styles: s } = await filled(
      ['indexed="1"'],
      '<colors><indexedColors><rgbColor rgb="FF000000"/><rgbColor rgb="FF010203"/></indexedColors></colors>',
    );
    expect(s.fill(1)).toBe("#010203");
  });

  it("resolves theme colours with tint, light before dark", async () => {
    const { styles: s } = await filled([
      'theme="0"',
      'theme="1"',
      'theme="4"',
      'theme="4" tint="0.5"',
      'theme="4" tint="-0.5"',
    ]);
    expect([1, 2, 3, 4, 5].map((i) => s.fill(i))).toEqual([
      null,
      "#000000",
      "#4472C4",
      "#A2B9E2",
      "#203864",
    ]);
  });

  it("reads the colours of the file's theme", async () => {
    const theme =
      '<a:theme xmlns:a="a"><a:themeElements><a:clrScheme><a:dk1><a:sysClr val="windowText" lastClr="111111"/></a:dk1><a:lt1><a:srgbClr val="EEEEEE"/></a:lt1></a:clrScheme></a:themeElements></a:theme>';
    const { styles: s } = await filled(['theme="0"', 'theme="1"'], "", {
      "xl/theme/theme1.xml": theme,
    });
    expect([s.fill(1), s.fill(2)]).toEqual(["#EEEEEE", "#111111"]);
  });
});

describe("formatCode", () => {
  it("reads own and built-in formats", async () => {
    const own =
      '<numFmts count="1"><numFmt numFmtId="164" formatCode="dd&quot;.&quot;mm"/></numFmts>';
    const ids = [0, 164, 14, 9, 30, 99];
    const { styles: s } = await open(
      styles(`${own}<cellXfs>${ids.map((i) => xf(0, i)).join("")}</cellXfs>`),
    );
    expect([0, 1, 2, 3, 4, 5, 77].map((i) => s.formatCode(i))).toEqual([
      "General",
      'dd"."mm',
      "mm-dd-yy",
      "0%",
      "mm-dd-yy",
      "General",
      "General",
    ]);
  });

  it("is General without a stylesheet", async () => {
    const book = await open();
    expect(book.styles.formatCode(0)).toBe("General");
    expect(book.styles.fill(0)).toBeNull();
    expect(book.parts.changed).toBe(false);
  });
});

describe("derive", () => {
  const change = {
    numberFormat: "yyyy-mm-dd",
    fill: "#AABBCC",
    bold: true,
    borderBottom: true,
  };

  it("applies each change and reuses an equal style", async () => {
    const { styles: s } = await open();
    const id = s.derive(0, change);
    expect(id).toBe(1);
    expect(s.formatCode(id)).toBe("yyyy-mm-dd");
    expect(s.fill(id)).toBe("#AABBCC");
    expect(s.derive(0, { ...change, fill: "#aabbcc" })).toBe(id);
    expect(s.derive(id, { bold: true, fill: "#AABBCC" })).toBe(id);
    expect(s.derive(0, {})).toBe(0);
    expect(s.derive(0, { bold: false, borderBottom: false })).toBe(0);
    const plain = s.derive(id, { bold: false, borderBottom: false });
    expect(plain).toBe(2);
    expect(s.fill(plain)).toBe("#AABBCC");
  });

  it("writes the parts of the stylesheet in the schema order, with their counts", async () => {
    const book = await open();
    book.styles.addFillDxf("#000000");
    book.styles.derive(0, change);
    const xml = serializeXml(book.parts.xml("xl/styles.xml"));
    const order = [
      ...xml.matchAll(/<(numFmts|fonts|fills|borders|cellXfs|dxfs)\b/g),
    ];
    expect(order.map((m) => m[1])).toEqual([
      "numFmts",
      "fonts",
      "fills",
      "borders",
      "cellXfs",
      "dxfs",
    ]);
    expect(xml).toContain('<fonts count="2">');
    expect(xml).toContain('<fills count="3">');
    expect(xml).toContain('<borders count="2">');
    expect(xml).toContain('<cellXfs count="2">');
    expect(xml).toContain(
      '<bottom style="thin"><color indexed="64"/></bottom>',
    );
  });

  it("keeps the built-in id of a built-in format and numbers new ones from 164", async () => {
    const book = await open();
    const codes = ["0%", "yyyy", "mm"];
    const ids = codes.map((c) => book.styles.derive(0, { numberFormat: c }));
    expect(ids.map((i) => book.styles.formatCode(i))).toEqual(codes);
    const xml = serializeXml(book.parts.xml("xl/styles.xml"));
    expect(xml).toContain('numFmtId="165"');
    expect(xml).toContain('numFmtId="9"');
  });
});

describe("differential fills", () => {
  it("adds one once and reads it back", async () => {
    const book = await open();
    const id = book.styles.addFillDxf("#C9DAF8");
    expect(book.styles.addFillDxf("#c9daf8")).toBe(id);
    expect(book.styles.addFillDxf("#000000")).toBe(id + 1);
    expect(book.styles.dxfFill(id)).toBe("#C9DAF8");
    expect(book.styles.dxfFill(99)).toBeNull();
  });

  it("reads the forms other programs write", async () => {
    const dxf = (inner: string) => `<dxf><fill>${inner}</fill></dxf>`;
    const both =
      '<patternFill patternType="solid"><fgColor rgb="FF111111"/><bgColor rgb="FF222222"/></patternFill>';
    const white = '<patternFill><bgColor rgb="FFFFFFFF"/></patternFill>';
    const { styles: s } = await open(
      styles(`<dxfs>${dxf(both)}${dxf(white)}<dxf><font/></dxf></dxfs>`),
    );
    expect([0, 1, 2].map((i) => s.dxfFill(i))).toEqual(["#222222", null, null]);
  });
});
