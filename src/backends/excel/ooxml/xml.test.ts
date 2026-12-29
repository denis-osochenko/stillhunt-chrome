import { describe, expect, it } from "vitest";
import {
  attr,
  child,
  childrenOf,
  descendants,
  localName,
  make,
  parseXml,
  serializeXml,
  setAttr,
  setText,
  textOf,
  XmlError,
} from "./xml";

const sheet = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n',
  '<!-- saved elsewhere --><x:worksheet xmlns:x="urn:main" xmlns:r="urn:rel">',
  '<?mso-application progid="Excel.Sheet"?><!-- <not a tag> -->',
  '<x:sheetData><x:row r="1" spans="1:2">',
  '<x:c r="A1" t="inlineStr"><x:is><x:t xml:space="preserve"> a &amp; b &#x1F600;</x:t></x:is></x:c>',
  '<x:c r="B1"><x:f>IF(A1&gt;"x",1,&quot;&quot;)</x:f><x:v/></x:c>',
  "</x:row></x:sheetData>",
  '<x:dataValidation sqref="A1" formula="a>b" prompt="line&#10;two" q=\'say "hi"\'/>',
  "<x:t><![CDATA[<b> & ]]]></x:t>\r\n<x:t>one\r\ntwo</x:t>",
  "</x:worksheet>\n<!-- end -->",
].join("");

const rootOf = (text: string) => parseXml(text).root;

function need<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Not found.");
  return value;
}

describe("parseXml and serializeXml", () => {
  it("writes a worksheet back exactly", () => {
    expect(serializeXml(parseXml(sheet))).toBe(sheet);
  });

  it("splits off what is around the root", () => {
    const doc = parseXml('\uFEFF<?xml version="1.0"?>\n<a/>\n');
    expect([doc.before, doc.root.name, doc.after]).toEqual([
      '\uFEFF<?xml version="1.0"?>\n',
      "a",
      "\n",
    ]);
  });

  it("writes an empty element as self-closing", () => {
    expect(serializeXml(parseXml('<a><b></b ><c  d="1" /></a>'))).toBe(
      '<a><b/><c d="1"/></a>',
    );
  });

  it("takes a very deep file", () => {
    const deep = "<a>".repeat(50_000) + "<b/>" + "</a>".repeat(50_000);
    const doc = parseXml(deep);
    expect(serializeXml(doc)).toBe(deep);
    expect(descendants(doc.root, "b")).toHaveLength(1);
  });

  it.each([
    ["nothing", ""],
    ["text", "hello"],
    ["an unclosed tag", "<a><b></b>"],
    ["an unclosed start tag", "<a"],
    ["a wrong end tag", "<a><b></a></b>"],
    ["an end tag alone", "</a>"],
    ["a second root", "<a/><b/>"],
    ["text after the root", "<a/>x"],
    ["a DOCTYPE", '<!DOCTYPE a [<!ENTITY x "y">]><a/>'],
    ["an unclosed comment", "<a><!-- </a>"],
    ["an unclosed CDATA section", "<a><![CDATA[x</a>"],
    ["an unclosed instruction", "<?xml <a/>"],
    ["a value without quotes", "<a b=1/>"],
    ["a bare less-than", "<a>1 < 2</a>"],
  ])("refuses %s", (_, text) => {
    expect(() => parseXml(text)).toThrow(XmlError);
  });
});

describe("finding", () => {
  const root = rootOf(sheet);

  it("matches element names without their prefix", () => {
    const data = need(child(root, "sheetData"));
    expect(data.name).toBe("x:sheetData");
    expect(localName(data)).toBe("sheetData");
    expect(childrenOf(data, "row")).toHaveLength(1);
    expect(childrenOf(root).map(localName)).toEqual([
      "sheetData",
      "dataValidation",
      "t",
      "t",
    ]);
    expect(child(root, "row")).toBeUndefined();
  });

  it("finds descendants in document order", () => {
    expect(descendants(root, "c").map((c) => attr(c, "r"))).toEqual([
      "A1",
      "B1",
    ]);
    expect(descendants(root, "t")).toHaveLength(3);
  });

  it("decodes values and text", () => {
    const rule = need(child(root, "dataValidation"));
    expect(attr(rule, "prompt")).toBe("line\ntwo");
    expect(attr(rule, "formula")).toBe("a>b");
    expect(attr(rule, "q")).toBe('say "hi"');
    expect(textOf(need(descendants(root, "t")[0]))).toBe(" a & b \u{1F600}");
    expect(textOf(need(descendants(root, "f")[0]))).toBe('IF(A1>"x",1,"")');
    expect(childrenOf(root, "t").map(textOf)).toEqual(["<b> & ]", "one\ntwo"]);
  });

  it("reads line ends and tabs as XML says", () => {
    const a = rootOf('<a b="1\r\n2\t3&#13;">x\ry&#13;\n<i>not own</i>&no;</a>');
    expect(attr(a, "b")).toBe("1 2 3\r");
    expect(textOf(a)).toBe("x\ny\r\n&no;");
  });

  it("matches a prefixed attribute only by its full name", () => {
    const a = rootOf('<a r:id="rId1"/>');
    expect(attr(a, "r:id")).toBe("rId1");
    expect(attr(a, "id")).toBeUndefined();
    expect(attr(a, "s:id")).toBeUndefined();
  });
});

describe("changing", () => {
  it("sets, replaces and removes attributes", () => {
    const doc = parseXml('<a x="1" y="2"/>');
    setAttr(doc.root, "x", 'a<b>&"c"\r\n\t');
    setAttr(doc.root, "z", "3");
    setAttr(doc.root, "y", null);
    setAttr(doc.root, "gone", null);
    expect(serializeXml(doc)).toBe(
      '<a x="a&lt;b&gt;&amp;&quot;c&quot;&#13;&#10;&#9;" z="3"/>',
    );
    expect(attr(doc.root, "x")).toBe('a<b>&"c"\r\n\t');
  });

  it.each([
    "plain",
    'a<b>&"c" ]]> _x0041_ \u{1F600}',
    " leading",
    "trailing ",
    "two\nlines",
    "windows\r\nlines",
    "",
  ])("keeps %j through writing and reading", (value) => {
    const doc = parseXml("<t>old<i/></t>");
    setText(doc.root, value);
    expect(textOf(rootOf(serializeXml(doc)))).toBe(value);
    expect(childrenOf(doc.root)).toEqual([]);
  });

  it.each([
    [" a", "preserve"],
    ["a\t", "preserve"],
    ["a\nb", "preserve"],
    ["a b", undefined],
    ["", undefined],
  ])("marks the white space of %j", (value, space) => {
    const t = rootOf("<t/>");
    setText(t, value);
    expect(attr(t, "xml:space")).toBe(space);
  });

  it("drops the characters XML forbids", () => {
    const t = rootOf("<t/>");
    const dirty = "a\u0000\u0008\u000B\u001F\uFFFE\uD800b\uDC00\u{1F600}";
    setText(t, dirty);
    setAttr(t, "v", dirty);
    expect(textOf(t)).toBe("ab\u{1F600}");
    expect(attr(t, "v")).toBe("ab\u{1F600}");
  });

  it("makes an element with the prefix of another", () => {
    const like = rootOf("<x:row/>");
    const t = make(like, "t");
    setText(t, "v");
    const c = make(like, "c", { r: "A1", s: '"' }, [t]);
    expect(serializeXml({ before: "", root: c, after: "" })).toBe(
      '<x:c r="A1" s="&quot;"><x:t>v</x:t></x:c>',
    );
    expect(make(rootOf("<row/>"), "c").name).toBe("c");
  });
});

describe("speed", () => {
  it("handles a worksheet of 2,000 rows and 9 columns", () => {
    const rows = Array.from({ length: 2000 }, (_, r) => {
      const cells = Array.from(
        { length: 9 },
        (_, c) =>
          `<c r="${"ABCDEFGHI"[c]}${r + 1}" s="3" t="s"><v>${r * 9 + c}</v></c>`,
      );
      return `<row r="${r + 1}" spans="1:9">${cells.join("")}</row>`;
    });
    const text = `<worksheet><sheetData>${rows.join("")}</sheetData></worksheet>`;
    const start = performance.now();
    const doc = parseXml(text);
    const parsed = performance.now();
    const out = serializeXml(doc);
    const done = performance.now();
    console.info(
      `parse ${(parsed - start).toFixed(1)} ms, serialise ${(done - parsed).toFixed(1)} ms`,
    );
    expect(out).toBe(text);
  });
});
