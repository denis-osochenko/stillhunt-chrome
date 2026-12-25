import { describe, expect, it } from "vitest";
import { partsOf, workbookParts, zipOf } from "@@/test/helpers/xlsx";
import { Package } from "../container/package";
import { Styles } from "./styles";

const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';

/** Styles of a workbook whose styles part is `xml` (the default part when omitted). */
async function stylesOf(
  xml?: string,
): Promise<{ pkg: Package; styles: Styles }> {
  const parts = workbookParts({ sheets: [{ title: "Tracker" }], styles: xml });
  const pkg = await Package.open(await zipOf(parts));
  return { pkg, styles: new Styles(pkg, "xl/workbook.xml") };
}

/** A styles part with the given collections; `cellXfs` lists the xf attributes of each style. */
function styleSheet(opts: {
  numFmts?: string;
  fills?: string;
  xfs: string[];
  dxfs?: string;
}): string {
  const fills =
    opts.fills ??
    '<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>';
  const xfs = opts.xfs.map((a) => `<xf ${a}/>`).join("");
  return (
    DECL +
    `<styleSheet ${NS}>` +
    (opts.numFmts ? `<numFmts count="1">${opts.numFmts}</numFmts>` : "") +
    '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
    `<fills count="${(fills.match(/<fill>/g) ?? []).length}">${fills}</fills>` +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${opts.xfs.length}">${xfs}</cellXfs>` +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    (opts.dxfs ?? "") +
    "</styleSheet>"
  );
}

const countOf = (text: string, tag: string): string | undefined =>
  new RegExp(`<${tag} count="(\\d+)"`).exec(text)?.[1];

describe("Styles.formatCode", () => {
  it("reads built-in and custom number formats, General when unknown", async () => {
    const { styles } = await stylesOf(
      styleSheet({
        numFmts: '<numFmt numFmtId="165" formatCode="0.000 &quot;kg&quot;"/>',
        xfs: [
          'numFmtId="0"',
          'numFmtId="14"',
          'numFmtId="165"',
          'numFmtId="200"',
        ],
      }),
    );
    expect(styles.formatCode(0)).toBe("General");
    expect(styles.formatCode(1)).toBe("m/d/yyyy");
    expect(styles.formatCode(2)).toBe('0.000 "kg"');
    expect(styles.formatCode(3)).toBe("General");
    expect(styles.formatCode(40)).toBe("General");
  });
});

describe("Styles.fillHex", () => {
  const fills =
    '<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFFF0000"/><bgColor indexed="64"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor indexed="10"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor theme="4" tint="0.39997558519241921"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor indexed="64"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"/></fill>';

  it("reads rgb, indexed and theme-with-tint solid fills; no fill, a pattern, white and automatic are null", async () => {
    const xfs = [
      'fillId="0"',
      'fillId="1"',
      'fillId="2"',
      'fillId="3"',
      'fillId="4"',
      'fillId="5"',
      'fillId="6"',
      'fillId="7"',
    ];
    const { styles } = await stylesOf(styleSheet({ fills, xfs }));
    expect(styles.fillHex(0)).toBeNull();
    expect(styles.fillHex(1)).toBeNull();
    expect(styles.fillHex(2)).toBe("#FF0000");
    expect(styles.fillHex(3)).toBe("#FF0000");
    expect(styles.fillHex(4)).toBe("#95B3D7");
    expect(styles.fillHex(5)).toBeNull();
    expect(styles.fillHex(6)).toBeNull();
    expect(styles.fillHex(7)).toBeNull();
    expect(styles.fillHex(99)).toBeNull();
  });
});

describe("Styles.withDateFormat", () => {
  it("returns the same style when its format already shows dates", async () => {
    const { pkg, styles } = await stylesOf(
      styleSheet({ xfs: ['numFmtId="0"', 'numFmtId="14"'] }),
    );
    expect(styles.withDateFormat(1)).toBe(1);
    expect(pkg.changed).toBe(false);
  });

  it("adds a copy that shows yyyy-mm-dd, once, and keeps the count right", async () => {
    const { pkg, styles } = await stylesOf();
    const dated = styles.withDateFormat(0);
    expect(dated).toBe(1);
    expect(styles.formatCode(dated)).toBe("yyyy-mm-dd");
    expect(styles.withDateFormat(0)).toBe(dated);
    const text = pkg.text("xl/styles.xml");
    expect(text).toContain(
      '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>',
    );
    expect(countOf(text, "cellXfs")).toBe("2");
    expect(text).toContain(
      '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>',
    );
    expect(pkg.changed).toBe(true);
  });

  it("keeps the other formats of the copied style", async () => {
    const { styles } = await stylesOf(
      styleSheet({
        numFmts: '<numFmt numFmtId="170" formatCode="#,##0.00"/>',
        xfs: ['numFmtId="170" fillId="0"'],
      }),
    );
    const dated = styles.withDateFormat(0);
    expect(styles.formatCode(dated)).toBe("yyyy-mm-dd");
    expect(styles.fillHex(dated)).toBeNull();
  });
});

describe("Styles.withFill and fillHex", () => {
  it("copies a style with a fill, reusing an equal fill and style", async () => {
    const { pkg, styles } = await stylesOf();
    const filled = styles.withFill(0, "#f1f3f4");
    expect(filled).toBe(1);
    expect(styles.fillHex(filled)).toBe("#F1F3F4");
    expect(styles.withFill(0, "#F1F3F4")).toBe(filled);
    const text = pkg.text("xl/styles.xml");
    expect(countOf(text, "fills")).toBe("3");
    expect(text).toContain('<fgColor rgb="FFF1F3F4"/>');
  });

  it("rejects a colour that is not #RRGGBB", async () => {
    const { styles } = await stylesOf();
    expect(() => styles.withFill(0, "red")).toThrow(RangeError);
  });
});

describe("Styles.header", () => {
  it("is bold, on the light grey fill, with a thin bottom border, and is reused", async () => {
    const { pkg, styles } = await stylesOf();
    const h = styles.header();
    expect(styles.header()).toBe(h);
    expect(styles.fillHex(h)).toBe("#F1F3F4");
    const text = pkg.text("xl/styles.xml");
    expect(text).toContain(
      '<font><b/><sz val="11"/><name val="Calibri"/></font>',
    );
    expect(text).toContain(
      '<bottom style="thin"><color indexed="64"/></bottom>',
    );
    expect(countOf(text, "fonts")).toBe("2");
    expect(countOf(text, "borders")).toBe("2");
    expect(countOf(text, "cellXfs")).toBe("2");
  });
});

describe("Styles.dxf", () => {
  it("adds a differential fill style once, in the dxfs element after cellStyles", async () => {
    const { pkg, styles } = await stylesOf();
    expect(styles.dxf("#FFC7CE")).toBe(0);
    expect(styles.dxf("#ffc7ce")).toBe(0);
    expect(styles.dxf("#C6EFCE")).toBe(1);
    const text = pkg.text("xl/styles.xml");
    expect(countOf(text, "dxfs")).toBe("2");
    expect(text).toContain(
      '<dxf><fill><patternFill patternType="solid"><fgColor rgb="FFFFC7CE"/><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf>',
    );
    expect(text.indexOf("<dxfs")).toBeGreaterThan(
      text.indexOf("</cellStyles>"),
    );
  });
});

describe("Styles part", () => {
  it("adds a minimal styles part when the workbook has none", async () => {
    const parts = workbookParts({ sheets: [{ title: "Tracker" }] });
    parts["xl/_rels/workbook.xml.rels"] =
      parts["xl/_rels/workbook.xml.rels"]?.replace(
        /<Relationship Id="rId\d+" Type="[^"]*\/styles"[^>]*\/>/,
        "",
      ) ?? "";
    delete parts["xl/styles.xml"];
    const pkg = await Package.open(await zipOf(parts));
    const styles = new Styles(pkg, "xl/workbook.xml");
    expect(pkg.has("xl/styles.xml")).toBe(true);
    expect(pkg.contentType("xl/styles.xml")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml",
    );
    expect(
      pkg.rels("xl/workbook.xml").some((r) => r.target === "xl/styles.xml"),
    ).toBe(true);
    expect(styles.formatCode(0)).toBe("General");
    expect(styles.withFill(0, "#F1F3F4")).toBe(1);
    const saved = await partsOf(await pkg.save());
    expect(saved["xl/styles.xml"]).toContain('<fgColor rgb="FFF1F3F4"/>');
  });

  it("adds its part under a free name when an unrelated styles part has the usual one", async () => {
    const parts = workbookParts({ sheets: [{ title: "Tracker" }] });
    parts["xl/_rels/workbook.xml.rels"] =
      parts["xl/_rels/workbook.xml.rels"]?.replace(
        /<Relationship Id="rId\d+" Type="[^"]*\/styles"[^>]*\/>/,
        "",
      ) ?? "";
    const pkg = await Package.open(await zipOf(parts));
    new Styles(pkg, "xl/workbook.xml");
    expect(pkg.rels("xl/workbook.xml").map((r) => r.target)).toContain(
      "xl/styles1.xml",
    );
    expect(pkg.text("xl/styles.xml")).toBe(parts["xl/styles.xml"]);
  });
});

describe("Styles part without its collections", () => {
  it("keeps the general format as style 0 when cellXfs is missing", async () => {
    const { styles } = await stylesOf(`${DECL}<styleSheet ${NS}></styleSheet>`);
    const dated = styles.withDateFormat(0);
    expect(dated).toBe(1);
    expect(styles.formatCode(0)).toBe("General");
    expect(styles.formatCode(dated)).toBe("yyyy-mm-dd");
  });

  it("starts fills with none and gray125 before it adds a fill", async () => {
    const { pkg, styles } = await stylesOf(
      `${DECL}<styleSheet ${NS}></styleSheet>`,
    );
    styles.withFill(0, "#F1F3F4");
    const text = pkg.text("xl/styles.xml");
    expect(text).toContain(
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>',
    );
  });
});
