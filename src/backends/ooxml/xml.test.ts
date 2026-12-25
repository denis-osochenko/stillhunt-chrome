import { describe, expect, it } from "vitest";
import { fixtureParts } from "@@/test/helpers/workbook";
import {
  attr,
  child,
  clone,
  decodeX,
  element,
  encodeX,
  escapeAttr,
  localName,
  parseXml,
  relId,
  scan,
  serialize,
  serializeDocument,
  setAttr,
  setText,
  textOf,
  unescape,
} from "./xml";

const roundTrips = (xml: string) => {
  expect(scan(xml).join("")).toBe(xml);
  expect(serializeDocument(parseXml(xml))).toBe(xml.trimEnd());
};

describe("xml", () => {
  it("keeps every part of the fixtures as it was", () => {
    for (const text of Object.values(fixtureParts("tracker"))) roundTrips(text);
  });

  it("keeps prefixes, comments, CDATA, self-closing tags and odd spacing", () => {
    roundTrips(
      `<?xml version="1.0"?>\n<!-- c > --><x:a k='1' j = "a>b"><x:b /><![CDATA[<z>]]> t </x:a >`,
    );
  });

  it.each([
    ["a DOCTYPE", "<!DOCTYPE a><a/>"],
    ["an open tag", "<a><b></a>"],
    ["a stray <", "<a>1 < 2</a>"],
    ["no element", "  "],
    ["a second close", "<a/></a>"],
  ])("refuses %s", (_, xml) => {
    expect(() => parseXml(xml)).toThrow(/readable Excel/);
  });

  it("reads and writes attributes in place", () => {
    const { root } = parseXml(`<c r="A1" s='2' xr:id="rId3"/>`);
    expect(attr(root, "r")).toBe("A1");
    expect(attr(root, "s")).toBe("2");
    expect(attr(root, "t")).toBeUndefined();
    expect(relId(root)).toBe("rId3");
    setAttr(root, "r", "B2");
    setAttr(root, "s", undefined);
    setAttr(root, "t", 'a"b$&');
    expect(serialize(root)).toBe(`<c r="B2" xr:id="rId3" t="a&quot;b$&amp;"/>`);
    expect(attr(root, "t")).toBe('a"b$&');
  });

  it("resolves only the named entities and character references", () => {
    expect(unescape("&amp;&lt;&gt;&quot;&apos;&#65;&#x41;&nbsp;")).toBe(
      "&<>\"'AA&nbsp;",
    );
    expect(escapeAttr('<\n"&')).toBe("&lt;&#10;&quot;&amp;");
  });

  it("reads and sets text, opening a self-closing element", () => {
    const { root } = parseXml("<a><t>x &amp; <![CDATA[<]]></t><v/></a>");
    expect(textOf(root)).toBe("x & <");
    setText(child(root, "v") as never, "1<2");
    expect(serialize(root)).toContain("<v>1&lt;2</v>");
  });

  it("builds elements and copies them deeply", () => {
    const made = element("x:a", { k: 1, skip: undefined }, [element("x:b")]);
    const copy = clone(made);
    setAttr(copy, "k", 2);
    copy.children.push("t");
    expect(serialize(made)).toBe(`<x:a k="1"><x:b/></x:a>`);
    expect(localName(made.name)).toBe("a");
  });

  it("holds what XML cannot as _xHHHH_, both ways", () => {
    const text = "a\u0001b\uFFFF _x0041_ \uD800 😀";
    const written = encodeX(text);
    expect(written).toBe("a_x0001_b_xFFFF_ _x005F_x0041_ _xD800_ 😀");
    expect(decodeX(written)).toBe(text);
  });
});
