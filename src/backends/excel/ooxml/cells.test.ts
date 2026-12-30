import { describe, expect, it } from "vitest";
import { cellXml, readCell, type CellValue } from "./cells";
import { SharedStrings } from "./strings";
import { parseXml } from "./xml";

const strings = new SharedStrings(
  parseXml(
    "<sst><si><t>plain</t></si><si><r><t>ri</t></r><r><rPr><b/></rPr><t>ch</t></r></si></sst>",
  ),
);
const read = (xml: string): CellValue => readCell(parseXml(xml), strings);

describe("readCell", () => {
  it.each<[string, string, CellValue]>([
    ["a shared string", `<c t="s"><v>0</v></c>`, "plain"],
    ["a rich shared string", `<c t="s"><v>1</v></c>`, "rich"],
    ["a shared string that is not there", `<c t="s"><v>9</v></c>`, ""],
    [
      "an inline string",
      `<c t="inlineStr"><is><r><t>a</t></r><r><t> b</t></r></is></c>`,
      "a b",
    ],
    ["a text result", `<c t="str"><f>A1</f><v>x &amp; y</v></c>`, "x & y"],
    ["true", `<c t="b"><v>1</v></c>`, true],
    ["false", `<c t="b"><v>0</v></c>`, false],
    ["an error", `<c t="e"><v>#N/A</v></c>`, "#N/A"],
    ["a number", `<c><v>46000.5</v></c>`, 46000.5],
    ["a number with its type", `<c t="n"><v>1E3</v></c>`, 1000],
    ["an ISO date", `<c t="d"><v>2026-03-01T10:00:00</v></c>`, "2026-03-01"],
    ["a saved formula result", `<c><f>1+1</f><v>2</v></c>`, 2],
    ["no value", `<c s="1"/>`, ""],
    ["a formula without a result", `<c><f>1+1</f></c>`, ""],
  ])("reads %s", (_, xml, value) => {
    expect(read(xml)).toBe(value);
  });
});

describe("cellXml", () => {
  it.each<CellValue>([
    "=1+1",
    "007",
    "  spaces  ",
    "two\nlines\r\nand a tab\t",
    'emoji 😀 & <tags> "quotes"',
    "control \u0001 \u001F",
    "literal _x0041_ and _x000D_",
    "half \uD83D",
    12.5,
    true,
    false,
  ])("writes %j and reads it back", (value) => {
    const xml = cellXml("x:", "B2", 3, value);
    expect(xml).toMatch(/^<x:c r="B2" s="3"/);
    expect(read(xml)).toBe(value);
  });

  it("writes text as text, and an empty value as a cell with its style", () => {
    expect(cellXml("", "A1", 0, "007")).toBe(
      `<c r="A1" t="inlineStr"><is><t xml:space="preserve">007</t></is></c>`,
    );
    expect(cellXml("", "A1", 4, "")).toBe(`<c r="A1" s="4"/>`);
    expect(cellXml("", "A1", 0, null)).toBe(`<c r="A1"/>`);
  });

  it("escapes a text that looks like an escape", () => {
    expect(cellXml("", "A1", 0, "_x0041_")).toContain("_x005F_x0041_");
  });
});
