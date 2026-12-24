import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import {
  attr,
  childrenNamed,
  element,
  escapeText,
  findAll,
  find,
  parseXml,
  removeAttr,
  rootOf,
  serializeXml,
  setAttr,
  setText,
  textOf,
  XmlError,
} from "./xml";

/** A sample in the shape Excel writes: declaration, namespaces, mixed content. */
const SAMPLE =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">\n' +
  "<sheetPr/>\n" +
  '<dimension ref="A1:B2"/>\n' +
  "<sheetData>\n" +
  '<row r="1" spans="1:2"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>42</v></c></row>\n' +
  '<row r="2"><c r="A2" t="str"><f>CONCAT(A1,"!")</f><v>hi&amp;bye</v></c></row>\n' +
  "</sheetData>\n" +
  "<!-- a comment -->\n" +
  '<autoFilter ref="A1:B2"/>\n' +
  "</worksheet>\n";

describe("parse and serialize", () => {
  it("round-trips a worksheet-shaped document byte for byte", () => {
    expect(serializeXml(parseXml(SAMPLE))).toBe(SAMPLE);
  });

  it("round-trips self-closing tags, CDATA and single-quoted attributes", () => {
    const doc = "<a><b/><c attr='x'><![CDATA[raw < stuff>]]></c></a>";
    expect(serializeXml(parseXml(doc))).toBe(doc);
  });

  it("keeps unknown elements, attributes and order", () => {
    const doc = '<w:b x="1" y="2"><w:u/></w:b>';
    const nodes = parseXml(doc);
    const root = rootOf(nodes);
    expect(root?.name).toBe("w:b");
    expect(root?.attrs.map((a) => `${a.name}=${a.value}`)).toEqual([
      "x=1",
      "y=2",
    ]);
    expect(findAll(must(root), "w:u")).toHaveLength(1);
    expect(serializeXml(nodes)).toBe(doc);
  });

  it("rejects malformed documents", () => {
    expect(() => parseXml("<a>")).toThrow(XmlError);
    expect(() => parseXml("<a><b></a>")).toThrow(XmlError);
    expect(() => parseXml("<a b=1></a>")).toThrow(XmlError);
    expect(() => parseXml("<a><!-- x</a>")).toThrow(XmlError);
  });
});

describe("DOM helpers", () => {
  it("finds elements by name, direct and deep", () => {
    const root = must(rootOf(parseXml(SAMPLE)));
    const data = must(find(root, "sheetData"));
    expect(childrenNamed(data, "row")).toHaveLength(2);
    expect(textOf(must(find(root, "f")))).toBe('CONCAT(A1,"!")');
    expect(find(root, "nope")).toBeNull();
  });

  it("reads and sets attributes with escaping", () => {
    const root = must(rootOf(parseXml('<a b="1"/>')));
    expect(attr(root, "b")).toBe("1");
    setAttr(root, "b", 'x&y<z>"q"');
    setAttr(root, "c", "plain");
    removeAttr(root, "b");
    expect(serializeXml([root])).toBe('<a c="plain"/>');
  });

  it("replaces element text, escaped for output", () => {
    const root = must(rootOf(parseXml("<t>a</t>")));
    setText(root, "5 < 6 & 7");
    expect(serializeXml([root])).toBe("<t>5 &lt; 6 &amp; 7</t>");
    expect(textOf(root)).toBe("5 < 6 & 7");
  });

  it("strips the code points XML forbids from text", () => {
    // Only tab, newline, carriage return and the rest of the printable range
    // survive; the others would make the part unreadable (ECMA-376 §22.2).
    expect(
      escapeText(
        "a\u0000b\tc\nd\re\u0007f\u000Bg\u000Ch\u001Fi\uFEFFj\uFFFEk\uFFFFl",
      ),
    ).toBe("ab\tc\nd\refghijkl");
  });

  it("keeps paired surrogates and strips lone ones", () => {
    expect(escapeText("a\uD83D\uDE00b")).toBe("a\uD83D\uDE00b"); // an emoji pair
    expect(escapeText("a\uD83Db")).toBe("ab"); // a lone high surrogate
    expect(escapeText("a\uDE00b")).toBe("ab"); // a lone low surrogate
  });

  it("concatenates rich text runs", () => {
    const root = must(
      rootOf(parseXml("<si><r><t>ab</t></r><r><t>cd</t></r></si>")),
    );
    expect(textOf(root)).toBe("abcd");
  });

  it("resolves character references", () => {
    const root = must(rootOf(parseXml("<t>&#65;&amp;&#x42;</t>")));
    expect(textOf(root)).toBe("A&B");
  });

  it("builds new elements", () => {
    const root = must(rootOf(parseXml("<a/>")));
    const c = element("c");
    setAttr(c, "r", "A1");
    const v = element("v");
    setText(v, "7");
    c.children.push(v);
    root.children.push(c);
    expect(serializeXml([root])).toBe('<a><c r="A1"><v>7</v></c></a>');
  });
});
