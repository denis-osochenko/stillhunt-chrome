import { describe, expect, it } from "vitest";
import {
  child,
  getAttr,
  parseXml,
  serializeXml,
  setAttr,
  setText,
  textContent,
  XmlError,
} from "./xml";

const SOURCE = `<?xml version="1.0"?>\n<a:r xmlns:a="urn:x" q="1 &amp; &quot;2&quot;"><!-- note --><a:t xml:space="preserve"> x &lt; y </a:t><a:e/><![CDATA[<raw>]]></a:r>`;

describe("parseXml", () => {
  it("writes back exactly what it read", () => {
    expect(serializeXml(parseXml(SOURCE))).toBe(SOURCE);
  });

  it("decodes text and attributes, and escapes what is set", () => {
    const { root } = parseXml(SOURCE);
    expect(getAttr(root, "q")).toBe('1 & "2"');
    const t = child(root, "t");
    expect(t && textContent(t)).toBe(" x < y ");
    setAttr(root, "q", '<"\n');
    setText(root, "a & b");
    expect(serializeXml({ prolog: "", root })).toBe(
      '<a:r xmlns:a="urn:x" q="&lt;&quot;&#10;">a &amp; b</a:r>',
    );
  });

  it("reads single-quoted attributes and a byte order mark", () => {
    const { root } = parseXml(`\uFEFF<a b='say "hi"'/>`);
    expect(getAttr(root, "b")).toBe('say "hi"');
  });

  it.each(["<a>", "<a></b>", "<a/><b/>", "text", "<a><!-- </a>", "<a b=1/>"])(
    "refuses %s",
    (source) => {
      expect(() => parseXml(source)).toThrow(XmlError);
    },
  );
});
