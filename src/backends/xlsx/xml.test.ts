import { describe, expect, it } from "vitest";
import {
  appendChild,
  attr,
  childElement,
  cloneElement,
  elementChildren,
  escapeAttr,
  escapeText,
  insertOrdered,
  newElement,
  newText,
  parseXml,
  removeAttr,
  serializeXml,
  setAttr,
  signature,
  textOf,
  unescapeXml,
  type XmlElement,
} from "./xml";

const SAMPLE = `\uFEFF<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<!-- top comment -->
<worksheet  xmlns="urn:x" xmlns:r='urn:r'>
  <sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t xml:space="preserve"> a &amp; b &lt;c&gt; </t></is></c><c r="B1"/></row>
    <row r="2"><c r="A2"><f>SUM(A1:A1)</f><v>3</v></c></row>
  </sheetData><![CDATA[raw <data>]]><?pi some?>
  <!-- inner --><tail a='x "q"'/>
</worksheet>
<!-- after -->
`;

describe("parseXml and serializeXml", () => {
  it("round trips a document byte for byte when nothing changed", () => {
    expect(serializeXml(parseXml(SAMPLE))).toBe(SAMPLE);
  });

  it("keeps attribute order, quotes, prefixes and comments", () => {
    const doc = parseXml(SAMPLE);
    expect(doc.root.attrs.map((a) => [a.name, a.quote])).toEqual([
      ["xmlns", '"'],
      ["xmlns:r", "'"],
    ]);
    expect(doc.prolog.length).toBeGreaterThan(1);
    expect(doc.epilog.length).toBe(3);
  });

  it("decodes attribute and text values", () => {
    const doc = parseXml(SAMPLE);
    const t = childElement(
      childElement(
        childElement(
          childElement(doc.root, "sheetData") as XmlElement,
          "row",
        ) as XmlElement,
        "c",
      ) as XmlElement,
      "is",
    );
    expect(t).toBeDefined();
    expect(textOf(t as XmlElement)).toBe(" a & b <c> ");
    expect(attr(elementChildren(doc.root, "tail")[0] as XmlElement, "a")).toBe(
      'x "q"',
    );
  });

  it("serialises a touched element from its parts and keeps untouched siblings exact", () => {
    const doc = parseXml(SAMPLE);
    const row = elementChildren(
      childElement(doc.root, "sheetData") as XmlElement,
      "row",
    )[1] as XmlElement;
    const f = childElement(
      elementChildren(row, "c")[0] as XmlElement,
      "f",
    ) as XmlElement;
    appendChild(f, newText("+1"));
    const out = serializeXml(doc);
    expect(out).toContain("<f>SUM(A1:A1)+1</f>");
    expect(out).toContain(
      `<c r="A1" t="inlineStr"><is><t xml:space="preserve"> a &amp; b &lt;c&gt; </t></is></c>`,
    );
    expect(out).toContain(`<tail a='x "q"'/>`);
    expect(out).toContain("<![CDATA[raw <data>]]>");
    expect(out.startsWith("\uFEFF<?xml")).toBe(true);
  });

  it("clears the source of every ancestor when a node changes", () => {
    const doc = parseXml(SAMPLE);
    const cell = elementChildren(
      childElement(doc.root, "sheetData") as XmlElement,
      "row",
    )[0] as XmlElement;
    setAttr(elementChildren(cell, "c")[1] as XmlElement, "s", "2");
    expect(doc.root.raw).toBeUndefined();
    expect(cell.raw).toBeUndefined();
    expect(serializeXml(doc)).toContain('<c r="B1" s="2"/>');
  });

  it("rejects malformed documents", () => {
    expect(() => parseXml("<a><b></a>")).toThrow(/malformed XML/);
    expect(() => parseXml("<a>")).toThrow();
    expect(() => parseXml("text only")).toThrow(/no root/);
    expect(() => parseXml("<a/>junk")).toThrow(/after the root/);
    expect(() => parseXml("<a x=1/>")).toThrow();
    expect(() => parseXml("<a><!-- open</a>")).toThrow();
  });

  it("reads a doctype and keeps it", () => {
    const src = '<!DOCTYPE a [ <!ENTITY x "y"> ]><a/>';
    expect(serializeXml(parseXml(src))).toBe(src);
  });
});

describe("escaping", () => {
  it("escapes text and attributes and decodes entities back", () => {
    expect(escapeText("a < b & c > d")).toBe("a &lt; b &amp; c &gt; d");
    expect(escapeAttr('say "hi"\n')).toBe("say &quot;hi&quot;&#10;");
    expect(unescapeXml("&amp;&lt;&gt;&quot;&apos;&#65;&#x42;&unknown;")).toBe(
      "&<>\"'AB&unknown;",
    );
    expect(unescapeXml("plain")).toBe("plain");
  });
});

describe("element helpers", () => {
  it("sets, removes and reads attributes", () => {
    const el = newElement("x", { a: "1" });
    setAttr(el, "b", "<2>");
    expect(attr(el, "b")).toBe("<2>");
    expect(el.attrs[1]?.value).toBe("&lt;2&gt;");
    setAttr(el, "a", "9");
    expect(attr(el, "a")).toBe("9");
    removeAttr(el, "b");
    expect(attr(el, "b")).toBeUndefined();
    removeAttr(el, "missing");
    expect(el.attrs.map((a) => a.name)).toEqual(["a"]);
  });

  it("finds children by local name, whatever the prefix", () => {
    const doc = parseXml(
      '<x:root xmlns:x="u"><x:item/><item/><other/></x:root>',
    );
    expect(elementChildren(doc.root, "item")).toHaveLength(2);
    expect(elementChildren(doc.root)).toHaveLength(3);
  });

  it("inserts children in schema order", () => {
    const root = newElement("w", {}, [
      newElement("sheetData"),
      newElement("pageMargins"),
    ]);
    insertOrdered(root, newElement("conditionalFormatting"), [
      "sheetData",
      "conditionalFormatting",
      "pageMargins",
    ]);
    insertOrdered(root, newElement("extLst"), [
      "sheetData",
      "conditionalFormatting",
      "pageMargins",
      "extLst",
    ]);
    insertOrdered(root, newElement("cols"), [
      "cols",
      "sheetData",
      "conditionalFormatting",
      "pageMargins",
      "extLst",
    ]);
    expect(root.children.map((c) => (c.kind === "el" ? c.name : "?"))).toEqual([
      "cols",
      "sheetData",
      "conditionalFormatting",
      "pageMargins",
      "extLst",
    ]);
  });

  it("compares structure and clones deeply without source text", () => {
    const a = parseXml('<a  x="1"><b/></a>').root;
    const b = newElement("a", { x: "1" }, [newElement("b")]);
    expect(signature(a)).toBe(signature(b));
    const copy = cloneElement(a);
    expect(copy.raw).toBeUndefined();
    expect(copy.children).toHaveLength(1);
    expect(serializeXml({ prolog: [], root: copy, epilog: [] })).toBe(
      '<a x="1"><b/></a>',
    );
  });
});
