import { describe, expect, it } from "vitest";
import { itemText, readValue, writeValue } from "./cell-values";
import { parseXml, type XmlElement } from "./xml";

const el = (xml: string): XmlElement => parseXml(xml).root;
const read = (xml: string, strings: string[] = []) =>
  readValue(el(xml), strings);
const source = (e: XmlElement): string => {
  const out: string[] = [];
  e.write(out);
  return out.join("");
};

describe("readValue", () => {
  it.each([
    ['<c r="A1"/>', null],
    ["<c><v>42.5</v></c>", 42.5],
    ['<c t="n"><v> </v></c>', null],
    ['<c t="s"><v>1</v></c>', "two"],
    ['<c t="s"><v>9</v></c>', null],
    ['<c t="str"><f>A2</f><v>a &amp; b</v></c>', "a & b"],
    ['<c t="b"><v>1</v></c>', true],
    ['<c t="b"><v>0</v></c>', false],
    ['<c t="e"><v>#N/A</v></c>', "#N/A"],
    ['<c t="d"><v>2026-12-22</v></c>', 46378],
    ['<c t="d"><v>2026-12-22T12:00:00</v></c>', 46378.5],
    ['<c t="d"><v>soon</v></c>', "soon"],
    ["<c><v>1E+2</v></c>", 100],
    ['<c t="inlineStr"><is><t> x </t></is></c>', " x "],
    ['<c t="inlineStr"/>', null],
  ])("%s", (xml, value) => {
    expect(read(xml, ["one", "two"])).toBe(value);
  });

  it("joins the runs of rich text and leaves phonetic hints out", () => {
    expect(
      itemText(
        el(
          "<si><r><rPr><b/></rPr><t>Tech</t></r><r><t> lead</t></r><rPh><t>no</t></rPh></si>",
        ),
      ),
    ).toBe("Tech lead");
  });

  it("reads escaped characters and line ends", () => {
    expect(itemText(el("<si><t>a_x000D_\r\nb_x005F_x0041_</t></si>"))).toBe(
      "a\r\nb_x0041_",
    );
  });
});

describe("writeValue", () => {
  it.each(["plain", " a  b ", "<&>\"'", "a\nb", "_x0041_", "\u0001", ""])(
    "round-trips %j",
    (text) => {
      const cell = el('<c r="B2" s="3"><v>1</v></c>');
      writeValue(cell, text);
      expect(readValue(el(source(cell)), [])).toBe(text === "" ? null : text);
      expect(cell.attr("s")).toBe("3");
    },
  );

  it("replaces a formula and what belongs to it", () => {
    const cell = el('<c r="B2" t="str" cm="1" vm="2"><f>A1</f><v>x</v></c>');
    writeValue(cell, 5);
    expect(source(cell)).toBe('<c r="B2"><v>5</v></c>');
    writeValue(cell, null);
    expect(source(cell)).toBe('<c r="B2"/>');
  });
});
