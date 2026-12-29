import { describe, expect, it } from "vitest";
import { decodeEscapes, encodeEscapes, richText } from "./strings";
import { parseXml } from "./xml";

describe("escapes", () => {
  it.each(["_x0041_", "_x0041_x0042_", "a\u000Bb\u0001", "plain _x12_ text"])(
    "round-trips %j",
    (text) => {
      expect(decodeEscapes(encodeEscapes(text))).toBe(text);
    },
  );

  it("decodes what Excel writes", () => {
    expect(decodeEscapes("a_x000D_b_x005F_x0041_")).toBe("a\rb_x0041_");
  });
});

describe("richText", () => {
  it("joins the runs and leaves the phonetic ones out", () => {
    const { root } = parseXml(
      '<si><r><rPr><b/></rPr><t>東</t></r><r><t xml:space="preserve">京 </t></r><rPh sb="0" eb="1"><t>トウ</t></rPh><phoneticPr fontId="1"/></si>',
    );
    expect(richText(root)).toBe("東京 ");
  });
});
