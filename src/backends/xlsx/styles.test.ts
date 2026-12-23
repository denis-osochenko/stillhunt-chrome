import { describe, expect, it } from "vitest";
import { parseXml } from "./xml";
import { DATE_FORMAT_CODE, StyleSheet, isDateFormat } from "./styles";
import { themePalette } from "./palette";

const EMPTY =
  '<styleSheet xmlns="x"><fonts count="1"><font><sz val="11"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>';

function sheet(xml = EMPTY): StyleSheet {
  return new StyleSheet(parseXml(xml));
}

describe("styles: number formats (excel PRD §9)", () => {
  it("recognises built-in and custom date formats", () => {
    expect(isDateFormat(14, undefined)).toBe(true);
    expect(isDateFormat(0, undefined)).toBe(false);
    expect(isDateFormat(164, "yyyy-mm-dd")).toBe(true);
    expect(isDateFormat(165, '"day "0')).toBe(false);
    expect(isDateFormat(166, "[$-409]d mmm")).toBe(true);
  });

  it("reports date styles and gives the date style once", () => {
    const s = sheet();
    expect(s.isDateStyle(1)).toBe(true);
    expect(s.isDateStyle(0)).toBe(false);
    const style = s.dateStyle();
    expect(s.isDateStyle(style)).toBe(true);
    expect(s.dateStyle()).toBe(style);
    expect(s.numFmtOf(style)).toBeGreaterThan(163);
    expect(s.doc.root.children.length).toBeGreaterThan(0);
    expect(DATE_FORMAT_CODE).toBe("yyyy-mm-dd");
  });
});

describe("styles: fills and colour rules (excel PRD §9)", () => {
  it("reads a solid fill as #RRGGBB and gives none for a plain cell", () => {
    const s = sheet();
    expect(s.fillHex(0)).toBeUndefined();
    const yellow = s.fillStyle(0, "#FFFF00");
    expect(s.fillHex(yellow)).toBe("#FFFF00");
    expect(s.fillStyle(0, undefined)).toBe(0);
  });

  it("returns the same index for the same fill", () => {
    const s = sheet();
    const a = s.fillStyle(0, "#00AA00");
    expect(s.fillStyle(0, "#00AA00")).toBe(a);
  });

  it("finds or adds colour-rule dxfs and reads their colour back", () => {
    const s = sheet();
    const id = s.dxf("#FF0000");
    expect(s.dxfHex(id)).toBe("FF0000");
    expect(s.dxf("#ff0000")).toBe(id);
    expect(s.dxfHex(99)).toBeUndefined();
  });

  it("adds the header style with its bold font and grey fill once", () => {
    const s = sheet();
    const header = s.headerStyle();
    expect(s.headerStyle()).toBe(header);
    expect(s.fillHex(header)).toBe("#F1F3F4");
  });
});

/** A styles part whose cellXfs index 2 is a solid fill with the given fgColor element. */
function fillWith(fgColor: string): string {
  return (
    '<styleSheet xmlns="x"><fonts count="1"><font><sz val="11"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    `<fill><patternFill patternType="solid">${fgColor}<bgColor indexed="64"/></patternFill></fill></fills>` +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1"/></cellXfs></styleSheet>'
  );
}

/** A theme part whose colour scheme is the given accent 6 and dark 1 (the rest are fixed). */
const THEME = `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="Test">
<a:dk1><a:srgbClr val="0A0B0C"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
<a:dk2><a:srgbClr val="1F2A44"/></a:dk2><a:lt2><a:srgbClr val="EEECE1"/></a:lt2>
<a:accent1><a:srgbClr val="111111"/></a:accent1><a:accent2><a:srgbClr val="222222"/></a:accent2><a:accent3><a:srgbClr val="333333"/></a:accent3>
<a:accent4><a:srgbClr val="444444"/></a:accent4><a:accent5><a:srgbClr val="555555"/></a:accent5><a:accent6><a:srgbClr val="123456"/></a:accent6>
<a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink>
</a:clrScheme></a:themeElements></a:theme>`;

describe("styles: colours of fills (excel PRD §4.4)", () => {
  it("reads a theme colour with its tint, from the default palette when there is no theme part", () => {
    // Office's "Green, Accent 6, Lighter 60%".
    const s = new StyleSheet(
      parseXml(fillWith('<fgColor theme="9" tint="0.6"/>')),
    );
    expect(s.fillHex(2)).toBe("#C5E0B4");
  });

  it("reads a theme colour through the workbook's theme part, in the theme's index order", () => {
    const palette = themePalette(parseXml(THEME));
    expect(
      new StyleSheet(
        parseXml(fillWith('<fgColor theme="9"/>')),
        palette,
      ).fillHex(2),
    ).toBe("#123456");
    expect(
      new StyleSheet(
        parseXml(fillWith('<fgColor theme="1"/>')),
        palette,
      ).fillHex(2),
    ).toBe("#0A0B0C");
  });

  it("darkens a theme colour with a negative tint", () => {
    // Office's "Green, Accent 6, Darker 50%" is 375623 in Excel, which keeps HLS in whole steps of 1/240;
    // the float HLS here may differ by one step in a channel.
    const s = new StyleSheet(
      parseXml(fillWith('<fgColor theme="9" tint="-0.5"/>')),
    );
    const channels = [0, 2, 4].map((i) =>
      parseInt((s.fillHex(2) ?? "").slice(1 + i, 3 + i), 16),
    );
    const excel = [0x37, 0x56, 0x23];
    channels.forEach((c, k) =>
      expect(Math.abs(c - (excel[k] as number))).toBeLessThanOrEqual(1),
    );
  });

  it("reads an indexed colour, and gives no colour for the system foreground and background", () => {
    expect(
      new StyleSheet(parseXml(fillWith('<fgColor indexed="5"/>'))).fillHex(2),
    ).toBe("#FFFF00");
    expect(
      new StyleSheet(parseXml(fillWith('<fgColor indexed="64"/>'))).fillHex(2),
    ).toBeUndefined();
  });
});
