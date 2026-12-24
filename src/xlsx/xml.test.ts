import { describe, expect, it } from "vitest";
import { FIXTURE_NAMES, fixtureParts } from "@@/test/fakes/excel/workbook";
import { XlsxError } from "./errors";
import {
  attr,
  attrNs,
  child,
  createElement,
  elements,
  ensureChild,
  insertInOrder,
  parseXml,
  removeAttr,
  serializeXml,
  setAttr,
  setText,
  textOf,
} from "./xml";

const xmlParts = FIXTURE_NAMES.flatMap((name) =>
  Object.entries(fixtureParts(name))
    .filter(([p]) => /\.(xml|rels|vml)$/.test(p))
    .map(([p, bytes]) => [`${name}/${p}`, new TextDecoder().decode(bytes)]),
);

describe("xml", () => {
  it.each(xmlParts)("%s: parsed and serialised unchanged", (_, source) => {
    expect(serializeXml(parseXml(source as string))).toBe(source);
  });

  it("keeps quotes, entities, comments, CDATA, instructions and whitespace", () => {
    const source =
      "﻿<?xml version='1.0'?>\r\n<!-- c --><a  b='1 &gt; 0' c=\">\" >\r\n <![CDATA[<x>]]><?pi y?><d/>&#x41;</a >\n";
    const doc = parseXml(source);
    expect(serializeXml(doc)).toBe(source);
    expect(attr(doc.root, "b")).toBe("1 > 0");
    expect(textOf(doc.root)).toBe("\n <x>A");
  });

  it.each([
    "<!DOCTYPE a [<!ENTITY x 'y'>]><a/>",
    "<a><b></a>",
    "<a>",
    "<a/><b/>",
    "<a b=1/>",
    "<a><!-- </a>",
    "plain text",
    "<a>".repeat(600) + "</a>".repeat(600),
  ])("refuses %s as corrupt", (source) => {
    expect(() => parseXml(source)).toThrow(XlsxError);
  });

  it("resolves namespaces by URI, whatever the prefix", () => {
    const doc = parseXml(
      '<x:a xmlns:x="urn:main" xmlns:q="urn:rel"><x:b q:id="r1" id="2"/></x:a>',
    );
    const b = child(doc.root, "b");
    expect(b?.ns).toBe("urn:main");
    expect(attrNs(b as never, "urn:rel", "id")).toBe("r1");
  });

  it("writes changed and new elements with the part's prefix, keeping the rest", () => {
    const doc = parseXml(
      '<x:a xmlns:x="urn:main"><x:c keep="&#65;"/><x:e></x:e></x:a>',
    );
    const order = ["b", "c", "d", "e"];
    insertInOrder(doc.root, createElement(doc.root, "d", { n: '<"\n' }), order);
    insertInOrder(doc.root, createElement(doc.root, "b"), order);
    const c = ensureChild(doc.root, "c", order);
    setAttr(c, "n", "1");
    setText(ensureChild(doc.root, "e", order), "a<b>\r");
    expect(serializeXml(doc)).toBe(
      '<x:a xmlns:x="urn:main"><x:b/><x:c keep="&#65;" n="1"/><x:d n="&lt;&quot;&#10;"/><x:e>a&lt;b&gt;&#13;</x:e></x:a>',
    );
    expect(elements(doc.root)).toHaveLength(4);
  });

  it("closes an emptied element and opens a filled one", () => {
    const doc = parseXml("<a><t>x</t><u/></a>");
    setText(child(doc.root, "t") as never, "");
    setText(child(doc.root, "u") as never, "y");
    expect(serializeXml(doc)).toBe("<a><t></t><u>y</u></a>");
  });

  it("removes an attribute, and leaves a tag alone when nothing changes", () => {
    const doc = parseXml("<a b='1' c='2'/>");
    setAttr(doc.root, "b", "1");
    removeAttr(doc.root, "missing");
    expect(serializeXml(doc)).toBe("<a b='1' c='2'/>");
    removeAttr(doc.root, "c");
    expect(serializeXml(doc)).toBe("<a b='1'/>");
  });
});
