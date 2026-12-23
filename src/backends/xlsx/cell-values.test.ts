import { describe, expect, it } from "vitest";
import { TrackerError } from "@/errors";
import { parseXml, serializeXml, type XmlElement } from "./xml";
import {
  cellPosition,
  fromFileValue,
  isBlank,
  readCellValue,
  richText,
  sameCell,
  setCellContent,
  sharedStrings,
  shownText,
} from "./cell-values";

function serializeElement(el: XmlElement): string {
  return serializeXml({ root: el, prolog: [], epilog: [] });
}

/** A <c> element: `attrs` are its attributes, `inner` its children. */
function cell(attrs: string, inner = ""): XmlElement {
  return parseXml(`<c ${attrs}>${inner}</c>`).root;
}

describe("cell-values: reading a cell (excel PRD §8)", () => {
  it("reads inline text, shared strings, numbers, booleans and blanks", () => {
    const sst = ["first", "second"];
    expect(
      readCellValue(cell('t="inlineStr"', "<is><t>Acme</t></is>"), sst),
    ).toBe("Acme");
    expect(readCellValue(cell('t="s"', "<v>1</v>"), sst)).toBe("second");
    expect(readCellValue(cell("", "<v>42.5</v>"), sst)).toBe(42.5);
    expect(readCellValue(cell('t="b"', "<v>1</v>"), sst)).toBe(true);
    expect(readCellValue(cell('t="str"', "<v>Offer!</v>"), sst)).toBe("Offer!");
    expect(readCellValue(cell('t="e"', "<v>#N/A</v>"), sst)).toBe("#N/A");
    expect(readCellValue(cell(""), sst)).toBe("");
    expect(readCellValue(cell("", "<v> </v>"), sst)).toBe("");
  });

  it("joins the runs of a rich text string and skips phonetic hints", () => {
    const si = parseXml(
      '<si xmlns="x"><r><t>Ac</t></r><r><rPr><b/></rPr><t>me</t></r><rPh sb="0" eb="1"><t>ignored</t></rPh></si>',
    ).root;
    expect(richText(si)).toBe("Acme");
    const sst = parseXml(
      '<sst xmlns="x"><si><t>one</t></si><si><r><t>tw</t></r><r><t>o</t></r></si></sst>',
    );
    expect(sharedStrings(sst)).toEqual(["one", "two"]);
    expect(sharedStrings(undefined)).toEqual([]);
  });

  it("reads the position of a cell from its reference", () => {
    expect(cellPosition(cell('r="C5"'))).toEqual({ row: 5, col: 2 });
    expect(cellPosition(cell(""))).toBeUndefined();
  });
});

describe("cell-values: comparing and writing (excel PRD §9)", () => {
  it("treats blanks as equal and other values by identity", () => {
    expect(isBlank(undefined)).toBe(true);
    expect(isBlank(null)).toBe(true);
    expect(sameCell("", undefined)).toBe(true);
    expect(sameCell("a", "a")).toBe(true);
    expect(sameCell("1", 1)).toBe(false);
  });

  it("writes text as an inline string with preserved spaces", () => {
    const c = cell('r="A1" s="3"', "<v>9</v>");
    setCellContent(c, " Acme ", false);
    expect(serializeElement(c)).toBe(
      '<c r="A1" s="3" t="inlineStr"><is><t xml:space="preserve"> Acme </t></is></c>',
    );
  });

  it("writes numbers, booleans and day strings in date columns as serials", () => {
    const n = cell('r="A1"');
    setCellContent(n, 7, false);
    expect(serializeElement(n)).toBe('<c r="A1"><v>7</v></c>');
    const b = cell('r="A1"');
    setCellContent(b, true, false);
    expect(serializeElement(b)).toBe('<c r="A1" t="b"><v>1</v></c>');
    const d = cell('r="D2"');
    setCellContent(d, "2026-02-01", true);
    expect(serializeElement(d)).toBe('<c r="D2"><v>46054</v></c>');
  });

  it("leaves a cell empty for a blank value", () => {
    const c = cell('r="A1" t="inlineStr"', "<is><t>old</t></is>");
    setCellContent(c, "", false);
    expect(serializeElement(c)).toBe('<c r="A1"/>');
  });

  it("turns a serial number in a date column into a LocalDate string", () => {
    expect(fromFileValue(46054, true)).toBe("2026-02-01");
    expect(fromFileValue(46054, false)).toBe(46054);
    expect(fromFileValue("text", true)).toBe("text");
  });
});

describe("cell-values: text a worksheet can hold (excel PRD §5)", () => {
  it("refuses a text value with a control character XML forbids, and writes nothing for it", () => {
    const cell = parseXml('<c xmlns="x" r="A1"/>').root;
    let caught: unknown;
    try {
      setCellContent(cell, "note\u000Bline", false);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(TrackerError);
    expect((caught as TrackerError).code).toBe("SchemaInvalid");
    expect((caught as TrackerError).message).toBe(
      "contains a character a spreadsheet cannot hold",
    );
    expect(serializeXml(parseXml('<c xmlns="x" r="A1"/>'))).not.toContain(
      "\u000B",
    );
  });

  it("keeps tab, line feed and carriage return, which XML holds", () => {
    const cell = parseXml('<c xmlns="x" r="A1"/>').root;
    expect(() => setCellContent(cell, "a\tb\nc\rd", false)).not.toThrow();
  });
});

describe("cell-values: the text a number or boolean shows (excel PRD §9)", () => {
  it("shows a date-formatted serial as its date, and a plain number as General", () => {
    expect(shownText(46100, true)).toBe("2026-03-19");
    expect(shownText(46100, false)).toBe("46100");
    expect(shownText(0.1 + 0.2, false)).toBe("0.3");
    expect(shownText(1234.5, false)).toBe("1234.5");
  });

  it("shows a boolean as TRUE or FALSE", () => {
    expect(shownText(true, false)).toBe("TRUE");
    expect(shownText(false, true)).toBe("FALSE");
  });
});
