import { describe, expect, it } from "vitest";
import { parseXml, serializeXml, type XmlElement } from "../container/xml";
import { readCell, readSharedStrings, writeCell } from "./cells";

/** A `<c>` element parsed from markup, so attributes and prefixes are the file's. */
function cellOf(markup: string): XmlElement {
  return parseXml(`<worksheet>${markup}</worksheet>`).root
    .children[0] as XmlElement;
}

function sstOf(markup: string): string[] {
  return readSharedStrings(parseXml(`<sst>${markup}</sst>`).root);
}

describe("readSharedStrings", () => {
  it("reads plain and rich strings, joining runs and skipping phonetic runs", () => {
    const shared = sstOf(
      "<si><t>plain</t></si>" +
        '<si><r><rPr><b/></rPr><t>Hel</t></r><r><t>lo</t></r><rPh sb="0" eb="1"><t>kana</t></rPh></si>' +
        "<si><t>a &amp; b</t></si>",
    );
    expect(shared).toEqual(["plain", "Hello", "a & b"]);
  });

  it("decodes _xHHHH_ escapes, and an escaped literal stays as written", () => {
    expect(
      sstOf("<si><t>a_x000D_b</t></si><si><t>_x005F_x0041_</t></si>"),
    ).toEqual(["a\rb", "_x0041_"]);
  });
});

describe("readCell", () => {
  const shared = ["first", "second"];

  it("reads numbers when the type is missing or n, and null when there is no value", () => {
    expect(readCell(cellOf('<c r="A1"><v>1.5</v></c>'), shared)).toBe(1.5);
    expect(readCell(cellOf('<c r="A1" t="n"><v>-2E3</v></c>'), shared)).toBe(
      -2000,
    );
    expect(readCell(cellOf('<c r="A1"/>'), shared)).toBeNull();
    expect(readCell(cellOf('<c r="A1" t="n"></c>'), shared)).toBeNull();
  });

  it("reads booleans, shared strings and out of range indices as null", () => {
    expect(readCell(cellOf('<c t="b"><v>1</v></c>'), shared)).toBe(true);
    expect(readCell(cellOf('<c t="b"><v>0</v></c>'), shared)).toBe(false);
    expect(readCell(cellOf('<c t="s"><v>1</v></c>'), shared)).toBe("second");
    expect(readCell(cellOf('<c t="s"><v>9</v></c>'), shared)).toBeNull();
  });

  it("reads inline and formula strings, joining rich runs of inline text", () => {
    expect(
      readCell(cellOf('<c t="inlineStr"><is><t>x &lt; y</t></is></c>'), shared),
    ).toBe("x < y");
    expect(
      readCell(
        cellOf('<c t="inlineStr"><is><r><t>a</t></r><r><t>b</t></r></is></c>'),
        shared,
      ),
    ).toBe("ab");
    expect(
      readCell(cellOf('<c t="str"><f>A1</f><v>cached</v></c>'), shared),
    ).toBe("cached");
    expect(
      readCell(cellOf('<c t="str"><f>A1</f><v>_x0041_</v></c>'), shared),
    ).toBe("A");
  });

  it("reads errors and dates as their text", () => {
    expect(readCell(cellOf('<c t="e"><v>#N/A</v></c>'), shared)).toBe("#N/A");
    expect(
      readCell(cellOf('<c t="d"><v>2026-12-25T10:00:00Z</v></c>'), shared),
    ).toBe("2026-12-25T10:00:00Z");
  });
});

describe("writeCell", () => {
  it("writes text as an inline string with preserved spaces, keeping the style", () => {
    const c = cellOf('<c r="B2" s="7"><f>A1</f><v>3</v></c>');
    writeCell(c, "  hi");
    expect(serializeXml({ before: "", root: c, after: "" })).toBe(
      '<c r="B2" s="7" t="inlineStr"><is><t xml:space="preserve">  hi</t></is></c>',
    );
  });

  it("drops formula, value and dynamic array markers, keeping extension children", () => {
    const c = cellOf(
      '<c r="A1" cm="1"><f t="array" ref="A1">B1</f><v>1</v><extLst/></c>',
    );
    writeCell(c, 2);
    expect(serializeXml({ before: "", root: c, after: "" })).toBe(
      '<c r="A1"><v>2</v><extLst/></c>',
    );
  });

  it("writes numbers and booleans, and an empty cell for null or the empty text", () => {
    const c = cellOf('<c r="A1" t="s" s="3"><v>0</v></c>');
    writeCell(c, 0.25);
    expect(serializeXml({ before: "", root: c, after: "" })).toBe(
      '<c r="A1" s="3"><v>0.25</v></c>',
    );
    writeCell(c, true);
    expect(serializeXml({ before: "", root: c, after: "" })).toBe(
      '<c r="A1" s="3" t="b"><v>1</v></c>',
    );
    writeCell(c, null);
    expect(serializeXml({ before: "", root: c, after: "" })).toBe(
      '<c r="A1" s="3"/>',
    );
    writeCell(c, "");
    expect(serializeXml({ before: "", root: c, after: "" })).toBe(
      '<c r="A1" s="3"/>',
    );
  });

  it("rejects a number that is not finite", () => {
    expect(() => writeCell(cellOf('<c r="A1"/>'), Number.NaN)).toThrow(
      RangeError,
    );
  });

  it("uses the prefix of the cell for the elements it creates", () => {
    const c = parseXml(
      '<x:worksheet xmlns:x="urn:x"><x:c r="A1"/></x:worksheet>',
    ).root.children[0] as XmlElement;
    writeCell(c, "a");
    expect(serializeXml({ before: "", root: c, after: "" })).toBe(
      '<x:c r="A1" t="inlineStr"><x:is><x:t xml:space="preserve">a</x:t></x:is></x:c>',
    );
  });

  const ROUND_TRIP = [
    "_x0041_ & <Co>",
    "a\nb",
    "\u0001",
    "ünï",
    "a\r\nb",
    "tab\there",
    "\ud83d\ude00",
    "x\ud800y",
    "  spaced  ",
  ];
  it.each(ROUND_TRIP)("round trips %j through the file text", (value) => {
    const c = cellOf('<c r="A1"/>');
    writeCell(c, value);
    const text = serializeXml({ before: "", root: c, after: "" });
    const back = readCell(
      parseXml(`<worksheet>${text}</worksheet>`).root.children[0] as XmlElement,
      [],
    );
    const expected = value.replace(/\r\n/g, "\n").replace(/\ud800y/, "\ufffdy");
    expect(back).toBe(expected);
  });

  it("writes the escapes of control characters and of literal escapes", () => {
    const c = cellOf('<c r="A1"/>');
    writeCell(c, "_x0041_\u0001\r");
    expect(serializeXml({ before: "", root: c, after: "" })).toBe(
      '<c r="A1" t="inlineStr"><is><t xml:space="preserve">_x005F_x0041__x0001__x000D_</t></is></c>',
    );
  });
});
