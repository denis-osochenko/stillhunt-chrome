import { describe, expect, it } from "vitest";
import {
  attr,
  child,
  childrenOf,
  descendants,
  isElement,
  localName,
  make,
  parseXml,
  serializeXml,
  setAttr,
  setText,
  textOf,
  TooLargeError,
  XmlError,
  type XmlElement,
} from "./xml";

const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const worksheet =
  DECL +
  '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:x14ac="urn:x14ac" mc:Ignorable="x14ac">' +
  '<!-- made elsewhere --><?keep this?><dimension ref="A1:B2"/><sheetData>' +
  '<row r="1" x14ac:dyDescent="0.25"><c r="A1" t="inlineStr"><is><t xml:space="preserve">  a &amp; &lt;b&gt; \n </t></is></c>' +
  '<c r="B1"><f>IF(A1&gt;0,"y",\'z\')</f><v/></c></row></sheetData>' +
  '<mc:AlternateContent><mc:Choice Requires="x14ac"><x14ac:thing a="1&#10;2&#9;3&quot;"/></mc:Choice><mc:Fallback/></mc:AlternateContent>' +
  "<extLst><ext><![CDATA[<not> & parsed]]></ext></extLst></worksheet>";

const root = (s: string): XmlElement => parseXml(s).root;

describe("xml.ts parse and serialize", () => {
  it("gives a worksheet back exactly", () => {
    expect(serializeXml(parseXml(worksheet))).toBe(worksheet);
  });

  it("keeps what is around the root", () => {
    const s = `${DECL}<!--a--><r/>\n<!--b-->\n`;
    const doc = parseXml(s);
    expect(doc.before).toBe(`${DECL}<!--a-->`);
    expect(doc.after).toBe("\n<!--b-->\n");
    expect(serializeXml(doc)).toBe(s);
  });

  it("normalises quotes and empty elements only", () => {
    expect(serializeXml(parseXml("<a x='\"' ><b></b ><c /></a>"))).toBe(
      '<a x="&quot;"><b/><c/></a>',
    );
  });

  it("decodes entities", () => {
    const el = root(
      '<t a="&apos;&#10;&#x1F600;">&amp; &lt; &gt; &quot; &apos; &#10; &#x1F600;</t>',
    );
    expect(textOf(el)).toBe("& < > \" ' \n 😀");
    expect(attr(el, "a")).toBe("'\n😀");
  });

  it("keeps a carriage return given as a reference", () => {
    const out = serializeXml(parseXml('<t a="&#13;">&#13;\n</t>'));
    expect(out).toBe('<t a="&#13;">&#13;\n</t>');
  });

  it("reads literal line ends as XML does", () => {
    const el = root('<t a="1\r\n2\t3\n4">x\r\ny\rz</t>');
    expect(attr(el, "a")).toBe("1 2 3 4");
    expect(textOf(el)).toBe("x\ny\nz");
  });

  it.each([
    "",
    "text",
    "<a>",
    "<a></b>",
    "<a/><b/>",
    "<a/>text",
    "x<a/>",
    "<a b/>",
    "<a b=1/>",
    '<a b="1" b="2"/>',
    '<a b="1"c="2"/>',
    '<a b="<"/>',
    "<a>&nbsp;</a>",
    "<a>a & b</a>",
    "<a>&#0;</a>",
    "<a>&#xD800;</a>",
    "<a>&#x110000;</a>",
    "<a>\u0001</a>",
    "<a>]]></a>",
    "<a><!-- x </a>",
    "<a><!-- a -- b --></a>",
    "<a><![CDATA[x</a>",
    "<a><?pi </a>",
    '<a x="1></a>',
    "<1a/>",
    "< a/>",
    "</a>",
    '<!DOCTYPE a [<!ENTITY x "y">]><a/>',
    "<a><!DOCTYPE a></a>",
    '<a/><?xml version="1.0"?>',
    "<a>".repeat(5000) + "</a>".repeat(5000),
  ])("refuses %j", (s) => {
    expect(() => parseXml(s)).toThrow(XmlError);
  });

  it("refuses to write a character XML cannot hold", () => {
    const doc = parseXml('<a b="1"/>');
    setText(doc.root, "bell\u0007");
    expect(() => serializeXml(doc)).toThrow(XmlError);
    doc.root.children = [];
    setAttr(doc.root, "b", "\ud800");
    expect(() => serializeXml(doc)).toThrow(XmlError);
  });

  it("refuses more elements than the worker has memory for", () => {
    const text = `<a>${"<b/>".repeat(1_000_000)}</a>`;
    expect(() => parseXml(text)).toThrow(TooLargeError);
  }, 20_000);

  it("parses 20,000 cells quickly", () => {
    const rows = Array.from(
      { length: 2000 },
      (_, r) =>
        `<row r="${r + 1}">${`<c r="A${r + 1}" s="1" t="s"><v>12</v></c>`.repeat(10)}</row>`,
    ).join("");
    const s = `<sheetData>${rows}</sheetData>`;
    const start = performance.now();
    const doc = parseXml(s);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(descendants(doc.root, "c")).toHaveLength(20000);
    expect(serializeXml(doc)).toBe(s);
  });
});

describe("xml.ts tree helpers", () => {
  const sheet = () =>
    root(
      '<x:s xmlns:x="u" xmlns:r="v"><x:row n="1"><x:c/></x:row><x:other><x:row n="2"/></x:other><x:row n="3" r:id="rId1"/></x:s>',
    );

  it("finds elements by local name", () => {
    const s = sheet();
    expect(localName("x:row")).toBe("row");
    expect(localName("row")).toBe("row");
    expect(child(s, "row")).toBe(s.children[0]);
    expect(child(s, "nope")).toBeUndefined();
    expect(childrenOf(s, "row").map((e) => attr(e, "n"))).toEqual(["1", "3"]);
    expect(descendants(s, "row").map((e) => attr(e, "n"))).toEqual([
      "1",
      "2",
      "3",
    ]);
  });

  it("tells elements from text and raw", () => {
    expect(root("<a>t<!--c--><b/></a>").children.map(isElement)).toEqual([
      false,
      false,
      true,
    ]);
  });

  it("reads an attribute by exact name, else by local name", () => {
    const el = root('<a xmlns:id="u" r:id="1" o:v="3" v="2"/>');
    expect(attr(el, "id")).toBe("1");
    expect(attr(el, "r:id")).toBe("1");
    expect(attr(el, "v")).toBe("2");
    expect(attr(el, "none")).toBeUndefined();
  });

  it("sets an attribute in place, appends and removes, by exact name", () => {
    const el = root('<a p="1" r:id="2" q="3"/>');
    setAttr(el, "p", "9");
    setAttr(el, "id", "new");
    setAttr(el, "q", null);
    setAttr(el, "absent", null);
    expect(el.attrs.map((a) => `${a.name}=${a.value}`)).toEqual([
      "p=9",
      "r:id=2",
      "id=new",
    ]);
  });

  it("reads and sets text, CDATA included, comments not", () => {
    const el = root("<a>1<b>2<![CDATA[<3\r\n>]]></b><!--no-->4</a>");
    expect(textOf(el)).toBe("12<3\n>4");
    setText(el, "<new>");
    expect(el.children).toEqual([{ text: "<new>" }]);
  });

  it("makes an element with the prefix of another", () => {
    const made = make(sheet(), "row", { r: "2" }, [{ text: "t" }]);
    expect(serializeXml({ before: "", root: made, after: "" })).toBe(
      '<x:row r="2">t</x:row>',
    );
    expect(make(root("<s/>"), "c").name).toBe("c");
  });
});
