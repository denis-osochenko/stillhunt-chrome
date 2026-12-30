import { describe, expect, it } from "vitest";
import {
  decodeEscapes,
  encodeEscapes,
  richText,
  SharedStrings,
} from "./strings";
import { parseXml } from "./xml";

describe("shared strings", () => {
  it("joins rich text and leaves phonetic hints out", () => {
    expect(
      richText(
        parseXml(
          `<si><r><t xml:space="preserve">東 </t></r><r><t>京</t></r><rPh sb="0" eb="1"><t>とう</t></rPh><phoneticPr fontId="1"/></si>`,
        ),
      ),
    ).toBe("東 京");
  });

  it("decodes _xHHHH_ after the XML entities", () => {
    const s = new SharedStrings(
      parseXml("<sst><si><t>a_x000D_b &amp;_x005F_x0041_</t></si></sst>"),
    );
    expect(s.at(0)).toBe("a\rb &_x0041_");
    expect(s.at(0)).toBe("a\rb &_x0041_");
  });

  it("a book without the part has no strings", () => {
    expect(new SharedStrings(undefined).at(0)).toBe("");
  });

  it("encodes only what XML cannot hold", () => {
    expect(encodeEscapes("a\tb\nc\u0007 😀 _x12_")).toBe(
      "a\tb\nc_x0007_ 😀 _x12_",
    );
    const s = "_x0007_\u0007\uFFFE";
    expect(decodeEscapes(encodeEscapes(s))).toBe(s);
  });
});
