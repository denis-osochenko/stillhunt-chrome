import { describe, expect, it } from "vitest";
import { parseXml } from "./xml";
import { DATE_FORMAT_CODE, StyleSheet, isDateFormat } from "./styles";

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
