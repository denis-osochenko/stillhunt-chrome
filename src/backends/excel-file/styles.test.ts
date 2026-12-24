import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import { writeZip } from "./zip";
import {
  readXlsx,
  writeXlsx,
  cellEl,
  sheetRoot,
  type XlSheet,
  type Xlsx,
} from "./xlsx";
import { attr, childrenNamed } from "./xml";
import {
  dxfFillId,
  ensureDateStyle,
  fillHexAt,
  headerXfIndex,
  stylesRoot,
  xfIsDate,
  xfAt,
} from "./styles";

const enc = new TextEncoder();
const dec = new TextDecoder();

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFB6D7A8"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/></styleSheet>`;

const SHEET_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" s="2" t="inlineStr"><is><t>coloured</t></is></c></row><row r="2"><c r="A2" s="1"><v>45000</v></c><c r="B2" s="0"><v>1</v></c><c r="C2"><v>2</v></c><c r="D2" s="2"><v>3</v></c></row></sheetData></worksheet>`;

const THEME_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="C00000"/></a:dk2><a:lt2><a:srgbClr val="EFEFEF"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme></a:themeElements></a:theme>`;

const PALETTE_XML =
  '<dxfs count="0"/><colors><indexedColors><rgbColor rgb="FF000000"/><rgbColor rgb="FFFFFFFF"/><rgbColor rgb="FFFF0000"/><rgbColor rgb="FF00FF00"/><rgbColor rgb="FF0000FF"/><rgbColor rgb="FFFFFF00"/><rgbColor rgb="FFFF00FF"/><rgbColor rgb="FF00FFFF"/></indexedColors></colors>';

async function load(
  opts: { styles?: string; theme?: string } = {},
): Promise<{ x: Xlsx; sheet: XlSheet }> {
  const bytes = await writeZip([
    {
      name: "[Content_Types].xml",
      bytes: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    },
    {
      name: "xl/workbook.xml",
      bytes: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Tracker" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      bytes: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    },
    ...(opts.styles === undefined
      ? []
      : [{ name: "xl/styles.xml", bytes: enc.encode(opts.styles) }]),
    ...(opts.theme === undefined
      ? []
      : [{ name: "xl/theme/theme1.xml", bytes: enc.encode(opts.theme) }]),
    { name: "xl/worksheets/sheet1.xml", bytes: enc.encode(SHEET_XML) },
  ]);
  const x = await readXlsx(bytes);
  return { x, sheet: must(x.sheets[0]) };
}

const styleOf = (
  x: Xlsx,
  sheet: XlSheet,
  row: number,
  col: number,
): string | undefined => attr(must(cellEl(x, sheet, row, col)), "s");

describe("fillHexAt", () => {
  it("reads the fill of a solid-filled cell", async () => {
    const { x, sheet } = await load({ styles: STYLES_XML });
    expect(fillHexAt(x, sheet, 1, 0)).toBe("#B6D7A8");
  });

  it("returns null for no style, a plain style or an unstyled cell", async () => {
    const { x, sheet } = await load({ styles: STYLES_XML });
    expect(fillHexAt(x, sheet, 2, 1)).toBeNull(); // s=0, fillId 0 = none
    expect(fillHexAt(x, sheet, 2, 2)).toBeNull(); // no s attribute
    expect(fillHexAt(x, sheet, 9, 9)).toBeNull(); // no cell at all
  });

  it("returns null for white and for theme colours", async () => {
    const white = await load({
      styles: STYLES_XML.replace('rgb="FFB6D7A8"', 'rgb="FFFFFFFF"'),
    });
    expect(fillHexAt(white.x, white.sheet, 1, 0)).toBeNull(); // white counts as uncoloured
    const themed = await load({
      styles: STYLES_XML.replace(
        '<fgColor rgb="FFB6D7A8"/>',
        '<fgColor theme="3"/>',
      ),
    });
    expect(fillHexAt(themed.x, themed.sheet, 1, 0)).toBeNull(); // no theme part to resolve against
  });

  it("resolves a theme fill through the workbook's colour scheme", async () => {
    const themed = await load({
      styles: STYLES_XML.replace(
        '<fgColor rgb="FFB6D7A8"/>',
        '<fgColor theme="3"/>',
      ),
      theme: THEME_XML,
    });
    expect(fillHexAt(themed.x, themed.sheet, 1, 0)).toBe("#C00000"); // theme 3 is dark 2
  });

  it("applies the tint factor to a theme fill", async () => {
    const tinted = await load({
      styles: STYLES_XML.replace(
        '<fgColor rgb="FFB6D7A8"/>',
        '<fgColor theme="7" tint="-0.5"/>',
      ),
      theme: THEME_XML,
    });
    expect(fillHexAt(tinted.x, tinted.sheet, 1, 0)).toBe("#806000"); // accent 4, half darker
  });

  it("treats a white theme fill as uncoloured", async () => {
    const white = await load({
      styles: STYLES_XML.replace(
        '<fgColor rgb="FFB6D7A8"/>',
        '<fgColor theme="0"/>',
      ),
      theme: THEME_XML,
    });
    expect(fillHexAt(white.x, white.sheet, 1, 0)).toBeNull(); // light 1 is white
  });

  it("resolves an indexed fill through the styles palette", async () => {
    const indexed = await load({
      styles: STYLES_XML.replace(
        '<fgColor rgb="FFB6D7A8"/>',
        '<fgColor indexed="2"/>',
      ).replace('<dxfs count="0"/>', PALETTE_XML),
    });
    expect(fillHexAt(indexed.x, indexed.sheet, 1, 0)).toBe("#FF0000");
  });

  it("keeps an indexed fill unresolvable without a palette", async () => {
    const noPalette = await load({
      styles: STYLES_XML.replace(
        '<fgColor rgb="FFB6D7A8"/>',
        '<fgColor indexed="23"/>',
      ),
    });
    expect(fillHexAt(noPalette.x, noPalette.sheet, 1, 0)).toBeNull();
  });
});

describe("date styles", () => {
  it("recognises date formats", async () => {
    const { x } = await load({ styles: STYLES_XML });
    expect(xfIsDate(x, xfAt(x, 0))).toBe(false);
    expect(xfIsDate(x, xfAt(x, 1))).toBe(true); // custom 164 yyyy-mm-dd
    expect(xfIsDate(x, xfAt(x, 2))).toBe(false);
    expect(xfIsDate(x, null)).toBe(false);
  });

  it("gives an unstyled date cell a date format built from style 0", async () => {
    const { x, sheet } = await load({ styles: STYLES_XML });
    ensureDateStyle(x, sheet, 2, 2); // C2, no s
    const s = Number(styleOf(x, sheet, 2, 2));
    expect(xfIsDate(x, xfAt(x, s))).toBe(true);
    // The custom yyyy-mm-dd format is reused, not duplicated.
    const codes = childrenNamed(
      must(childrenNamed(stylesRoot(x), "numFmts")[0]),
      "numFmt",
    );
    expect(codes).toHaveLength(1);
  });

  it("keeps a cell that already formats dates", async () => {
    const { x, sheet } = await load({ styles: STYLES_XML });
    ensureDateStyle(x, sheet, 2, 0); // A2, s=1 already a date
    expect(styleOf(x, sheet, 2, 0)).toBe("1");
  });

  it("keeps the fill when adding a date format to a coloured cell", async () => {
    const { x, sheet } = await load({ styles: STYLES_XML });
    ensureDateStyle(x, sheet, 2, 3); // D2, s=2 with the seed green fill
    const s = Number(styleOf(x, sheet, 2, 3));
    expect(xfIsDate(x, xfAt(x, s))).toBe(true);
    expect(fillHexAt(x, sheet, 2, 3)).toBe("#B6D7A8");
  });

  it("reuses one new format for all plain cells", async () => {
    const { x, sheet } = await load({ styles: STYLES_XML });
    ensureDateStyle(x, sheet, 2, 1); // B2, s=0
    ensureDateStyle(x, sheet, 2, 2); // C2, no s
    expect(styleOf(x, sheet, 2, 1)).toBe(styleOf(x, sheet, 2, 2));
  });
});

describe("header and dxf formats", () => {
  it("builds a bold grey header format with a bottom border", async () => {
    const { x } = await load({ styles: STYLES_XML });
    const s = headerXfIndex(x);
    const xf = must(xfAt(x, s));
    expect(attr(xf, "fillId")).not.toBe("0");
    const fills = childrenNamed(
      must(childrenNamed(stylesRoot(x), "fills")[0]),
      "fill",
    );
    const fg = must(
      childrenNamed(
        must(
          childrenNamed(
            must(fills[Number(must(attr(xf, "fillId")))]),
            "patternFill",
          )[0],
        ),
        "fgColor",
      )[0],
    );
    expect(attr(fg, "rgb")).toBe("FFF1F3F4");
    const fonts = childrenNamed(
      must(childrenNamed(stylesRoot(x), "fonts")[0]),
      "font",
    );
    expect(
      childrenNamed(must(fonts[Number(must(attr(xf, "fontId")))]), "b"),
    ).toHaveLength(1);
    const borders = childrenNamed(
      must(childrenNamed(stylesRoot(x), "borders")[0]),
      "border",
    );
    expect(
      childrenNamed(
        must(borders[Number(must(attr(xf, "borderId")))]),
        "bottom",
      ),
    ).toHaveLength(1);
    // A second call reuses the same format.
    expect(headerXfIndex(x)).toBe(s);
  });

  it("reuses an existing bold font, fill and border", async () => {
    const { x } = await load({
      styles: STYLES_XML.replace(
        '<fonts count="1">',
        '<fonts count="2"><font><b/><sz val="11"/></font>',
      ).replace(
        '<fill><patternFill patternType="none"/></fill>',
        '<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F3F4"/></patternFill></fill>',
      ),
    });
    const before = childrenNamed(
      must(childrenNamed(stylesRoot(x), "fonts")[0]),
      "font",
    ).length;
    const s = headerXfIndex(x);
    const xf = must(xfAt(x, s));
    expect(Number(attr(xf, "fontId"))).toBe(0); // the existing bold font
    expect(
      childrenNamed(must(childrenNamed(stylesRoot(x), "fonts")[0]), "font"),
    ).toHaveLength(before);
  });

  it("creates and reuses dxf fills", async () => {
    const { x } = await load({ styles: STYLES_XML });
    const first = dxfFillId(x, "#D9EAD3");
    expect(dxfFillId(x, "#D9EAD3")).toBe(first);
    const other = dxfFillId(x, "#E8EAED");
    expect(other).not.toBe(first);
    const dxfs = childrenNamed(
      must(childrenNamed(stylesRoot(x), "dxfs")[0]),
      "dxf",
    );
    const bg = must(
      childrenNamed(
        must(childrenNamed(must(dxfs[first]), "fill")[0]),
        "patternFill",
      )[0],
    );
    expect(attr(must(childrenNamed(bg, "bgColor")[0]), "rgb")).toBe("FFD9EAD3");
  });
});

describe("a file without styles.xml", () => {
  it("creates one and still styles cells", async () => {
    const { x, sheet } = await load();
    ensureDateStyle(x, sheet, 2, 2);
    const s = Number(styleOf(x, sheet, 2, 2));
    expect(xfIsDate(x, xfAt(x, s))).toBe(true);
    const bytes = await writeXlsx(x);
    const again = await readXlsx(bytes);
    expect(again.parts.has("xl/styles.xml")).toBe(true);
    expect(dec.decode(must(again.parts.get("xl/styles.xml")))).toContain(
      "styleSheet",
    );
  });

  it("keeps the rest of the sheet intact", async () => {
    const { x } = await load();
    const bytes = await writeXlsx(x);
    const again = await readXlsx(bytes);
    expect(sheetRoot(again, must(again.sheets[0])).name).toBe("worksheet");
  });
});
