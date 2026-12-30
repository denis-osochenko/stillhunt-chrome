import { describe, expect, it } from "vitest";
import {
  FIRST_OWN_STYLE,
  makeBook,
  solidFill,
  type BookSpec,
  type BookValue,
  type SheetSpec,
} from "@@/test/fakes/excel/make-book";
import { checkXlsx, unzip } from "@@/test/helpers/check-xlsx";
import { Package } from "../package";
import { Workbook } from "../workbook";
import { copyLine, pasteLine } from "./line-copy";

const MAIN = "xl/worksheets/sheet1.xml";
const TAB = { path: MAIN };
const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const TC =
  "http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";

const open = async (bytes: Uint8Array): Promise<Workbook> => {
  expect(checkXlsx(bytes)).toEqual([]);
  return new Workbook(await Package.open(bytes));
};

/** A book with one tab `Tracker`: a header, the row under test, and a neighbour. */
function book(
  cells: BookValue[],
  sheet: Partial<SheetSpec> = {},
  spec: Partial<BookSpec> = {},
): Uint8Array {
  return makeBook({
    sheets: [
      { name: "Tracker", rows: [["Company"], cells, ["Next"]], ...sheet },
    ],
    ...spec,
  });
}

/** The same tab with nothing on row 2: no cells, links, merges or comments. */
const blank = (spec: Partial<BookSpec> = {}): Uint8Array => book([], {}, spec);

interface Pasted {
  wb: Workbook;
  xml: (path: string) => string;
  names: string[];
}

async function paste(
  target: Uint8Array,
  data: string,
  row = 2,
): Promise<Pasted> {
  const wb = await open(target);
  expect(pasteLine(wb, TAB, row, data)).toBe(true);
  wb.commit();
  const out = await wb.pkg.bytes(new Date(2026, 0, 1));
  expect(checkXlsx(out)).toEqual([]);
  const files = unzip(out);
  return {
    wb: await open(out),
    xml: (path) => files.get(path)?.toString("utf8") ?? "",
    names: [...files.keys()],
  };
}

const copy = async (bytes: Uint8Array, row = 2): Promise<string> =>
  copyLine(await open(bytes), TAB, row);

/** Copy row 2, paste it into `target`, and expect the copy of the result to be the same. */
async function again(
  source: Uint8Array,
  target: Uint8Array = blank(),
): Promise<Pasted> {
  const data = await copy(source);
  const out = await paste(target, data);
  expect(JSON.parse(copyLine(out.wb, TAB, 2))).toEqual(JSON.parse(data));
  return out;
}

const cellOf = (xml: string, ref: string): string =>
  new RegExp(`<c r="${ref}"(?:[^>]*/>|[^>]*>.*?</c>)`).exec(xml)?.[0] ?? "";

describe("a line: values and formulas", () => {
  it("values keep their type", async () => {
    const source = book([
      "+48 600",
      "007",
      "=1+1",
      12.5,
      true,
      { raw: { t: "e", inner: "<v>#DIV/0!</v>" } },
      { raw: { t: "d", inner: "<v>2026-12-01</v>" } },
      { v: 46000, s: 1 },
      'a <b> & "c"\n_x0041_',
    ]);
    const out = await again(source);
    const strings = out.wb.strings;
    const sheet = out.wb.sheet(MAIN);
    expect(cellOf(out.xml(MAIN), "A2")).toContain(`t="inlineStr"`);
    expect(cellOf(out.xml(MAIN), "C2")).not.toContain("<f>");
    expect(cellOf(out.xml(MAIN), "D2")).toBe(`<c r="D2"><v>12.5</v></c>`);
    expect(cellOf(out.xml(MAIN), "E2")).toBe(`<c r="E2" t="b"><v>1</v></c>`);
    expect(cellOf(out.xml(MAIN), "F2")).toContain(`t="e"><v>#DIV/0!</v>`);
    expect(cellOf(out.xml(MAIN), "G2")).toContain(`t="d"><v>2026-12-01</v>`);
    expect(sheet.styleAt(2, 8)).toBe(1);
    expect(strings).toBeDefined();
  });

  it("rich text of a shared string keeps its runs", async () => {
    const sst = `<sst xmlns="${NS}"><si><r><t>plain </t></r><r><rPr><b/><color theme="4"/><rFont val="Arial"/></rPr><t>bold</t></r><rPh sb="0" eb="1"><t>no</t></rPh></si></sst>`;
    const source = book(
      [{ raw: { t: "s", inner: "<v>0</v>" } }],
      {},
      {
        parts: [
          {
            path: "xl/sharedStrings.xml",
            type: `${TYPE}.sharedStrings+xml`,
            data: sst,
            kind: "sharedStrings",
          },
        ],
        inline: true,
      },
    );
    const out = await again(source);
    expect(cellOf(out.xml(MAIN), "A2")).toBe(
      `<c r="A2" t="inlineStr"><is><r><t xml:space="preserve">plain </t></r><r><rPr><b/><color rgb="FF4472C4"/><rFont val="Arial"/></rPr><t xml:space="preserve">bold</t></r></is></c>`,
    );
  });

  it("formulas move with the row, shared and array ones written out", async () => {
    const source = makeBook({
      sheets: [
        {
          name: "Tracker",
          rows: [
            ["h"],
            [{ f: `<f t="shared" ref="A2:A3" si="0">B2+$B$2+B$1</f>`, v: 3 }],
            [{ f: `<f t="shared" si="0"/>`, v: 4 }],
          ],
        },
      ],
    });
    const second = await copy(source, 3);
    const out = await paste(
      makeBook({ sheets: [{ name: "Tracker", rows: [["h"]] }] }),
      second,
      7,
    );
    expect(cellOf(out.xml(MAIN), "A7")).toBe(
      `<c r="A7"><f>B7+$B$2+B$1</f><v>4</v></c>`,
    );

    const more = book([
      { f: 'A1&"x"', v: "ax" },
      { f: `<f t="array" ref="B2:C2">A1:A2</f>`, v: 1 },
      { f: "1=1", v: true },
      { f: "1/0", raw: { t: "e", inner: "<f>1/0</f><v>#DIV/0!</v>" } },
      { f: "A9" },
    ]);
    const moved = await paste(blank(), await copy(more), 5);
    const xml = moved.xml(MAIN);
    expect(cellOf(xml, "A5")).toContain(
      `t="str"><f>A4&amp;&quot;x&quot;</f><v>ax</v>`,
    );
    expect(cellOf(xml, "B5")).toContain(`<f t="array" ref="B5:C5">A4:A5</f>`);
    expect(cellOf(xml, "C5")).toContain(`t="b"><f>1=1</f>`);
    expect(cellOf(xml, "D5")).toContain(`t="e"><f>1/0</f><v>#DIV/0!</v>`);
    expect(cellOf(xml, "E5")).toBe(`<c r="E5"><f>A12</f></c>`);
  });
});

const FORMATTED: Partial<BookSpec> = {
  fills: [solidFill("123456")],
  numFmts: [`<numFmt numFmtId="170" formatCode="0.000"/>`],
  xfs: [
    `<xf numFmtId="170" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1" quotePrefix="1"><alignment horizontal="center" wrapText="1"/><protection locked="0"/></xf>`,
  ],
};
const OWN = FIRST_OWN_STYLE;

describe("a line: formats and the row", () => {
  it("formats come back into a file that lacks them, and only once", async () => {
    const source = book(
      [
        { v: 1, s: OWN },
        { v: 2, s: OWN },
        { v: "", s: 2 },
      ],
      {},
      FORMATTED,
    );
    const out = await again(source);
    const styles = out.xml("xl/styles.xml");
    expect(styles.match(/formatCode="0\.000"/g)).toHaveLength(1);
    expect(styles.match(/rgb="FF123456"/g)).toHaveLength(1);
    expect(styles).toContain(`horizontal="center"`);
    expect(out.wb.sheet(MAIN).styleAt(2, 1)).toBe(OWN);
    expect(out.wb.sheet(MAIN).styleAt(2, 2)).toBe(OWN);
    // The yellow fill is there already.
    expect(out.wb.sheet(MAIN).styleAt(2, 3)).toBe(2);
  });

  it("renumbered styles give the same look without new entries", async () => {
    const source = book([{ v: 1, s: OWN }], {}, FORMATTED);
    const other: Partial<BookSpec> = {
      fills: [solidFill("ABCDEF"), solidFill("123456")],
      numFmts: [`<numFmt numFmtId="200" formatCode="0.000"/>`],
      xfs: [
        `<xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0"/>`,
        `<xf numFmtId="200" fontId="0" fillId="4" borderId="0" xfId="0" quotePrefix="1"><alignment wrapText="1" horizontal="center"/><protection locked="0"/></xf>`,
      ],
    };
    const target = blank(other);
    const out = await again(source, target);
    expect(out.wb.sheet(MAIN).styleAt(2, 1)).toBe(OWN + 1);
    expect(out.xml("xl/styles.xml")).toBe(
      unzip(target).get("xl/styles.xml")?.toString("utf8"),
    );
  });

  it("height, hidden and the style of the row", async () => {
    const attrs = `ht="33" customHeight="1" hidden="1" s="${OWN}" customFormat="1" spans="1:1"`;
    const source = book(["a"], { rowAttrs: { 2: attrs } }, FORMATTED);
    const out = await again(source);
    expect(out.xml(MAIN)).toMatch(
      /<row r="2" ht="33" customHeight="1" hidden="1" s="\d+" customFormat="1">/,
    );
    expect(out.xml("xl/styles.xml")).toContain("123456");
  });

  it("a row with a height and no cells, also in a prefixed file", async () => {
    const source = book([], { rowAttrs: { 2: `ht="40" customHeight="1"` } });
    const out = await again(source, blank({ prefix: true }));
    expect(out.xml(MAIN)).toContain(`ht="40" customHeight="1"`);
  });

  it("a blank row loses nothing it did not have, and gains no format", async () => {
    const source = book(["a"]);
    const target = book([
      { v: "", s: 2 },
      { v: "", s: 2 },
    ]);
    const out = await again(source, target);
    expect(out.wb.sheet(MAIN).styleAt(2, 2)).toBe(0);
  });
});

describe("a line: merged cells and links", () => {
  const LINKS: Partial<SheetSpec> = {
    after: `<mergeCells count="2"><mergeCell ref="B2:C2"/><mergeCell ref="D2:D3"/></mergeCells><hyperlinks><hyperlink ref="A2" r:id="rId1" location="top" display="d" tooltip="t"/><hyperlink ref="D2" location="Tracker!E2"/><hyperlink ref="E2" location="'Other'!A2"/><hyperlink ref="F2:F3" location="A1"/></hyperlinks>`,
    rels: [
      {
        id: "rId1",
        kind: "hyperlink",
        target: "https://jobs.example/?a=1&b=2",
        external: true,
      },
    ],
  };

  it("those of this row alone come back", async () => {
    const source = book(["a"], LINKS);
    const out = await again(source);
    const xml = out.xml(MAIN);
    expect(xml).toContain(`<mergeCells count="1"><mergeCell ref="B2:C2"/>`);
    expect(xml).not.toContain("F2");
    expect(xml).toContain(`location="top" display="d" tooltip="t"`);
    const rels = out.xml("xl/worksheets/_rels/sheet1.xml.rels");
    expect(rels).toContain(`Target="https://jobs.example/?a=1&amp;b=2"`);
    expect(rels).toContain(`TargetMode="External"`);
  });

  it("a link to its own row follows the row, others do not", async () => {
    const out = await paste(blank(), await copy(book(["a"], LINKS)), 9);
    const xml = out.xml(MAIN);
    expect(xml).toContain(`ref="D9" location="Tracker!E9"`);
    expect(xml).toContain(
      `ref="E9" location="&apos;Other&apos;!A2"`.replaceAll("&apos;", "'"),
    );
  });

  it("neighbours keep theirs, and a link or merge that is there stays alone", async () => {
    const data = await copy(book(["a"], LINKS));
    const target = book([], {
      after: `<mergeCells count="1"><mergeCell ref="C2:D2"/></mergeCells><hyperlinks><hyperlink ref="A2" location="z"/></hyperlinks>`,
    });
    const xml = (await paste(target, data)).xml(MAIN);
    expect(xml).toContain(`<mergeCells count="1"><mergeCell ref="C2:D2"/>`);
    expect(xml.match(/ref="A2"/g)).toHaveLength(1);
  });
});

const VML = `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="1"/></o:shapelayout><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"/><v:shape id="_x0000_s1025" type="#_x0000_t202" style="position:absolute;width:300pt;height:90pt;visibility:hidden" fillcolor="#ffffcc"><x:ClientData ObjectType="Note"><x:Anchor>2, 15, 0, 2, 4, 15, 5, 4</x:Anchor><x:Row>1</x:Row><x:Column>1</x:Column><x:Visible/></x:ClientData></v:shape><v:shape id="_x0000_s1026" type="#_x0000_t202" style="position:absolute;visibility:hidden"><x:ClientData ObjectType="Note"><x:Anchor>3, 15, 0, 2, 5, 15, 4, 4</x:Anchor><x:Row>1</x:Row><x:Column>2</x:Column></x:ClientData></v:shape></xml>`;

const PERSON = "{11111111-1111-1111-1111-111111111111}";
const ROOT = "{22222222-2222-2222-2222-222222222222}";
const REPLY = "{33333333-3333-3333-3333-333333333333}";

const COMMENTED: [Partial<SheetSpec>, Partial<BookSpec>] = [
  {
    after: `<legacyDrawing r:id="rId1"/>`,
    rels: [
      { id: "rId1", kind: "vmlDrawing", target: "../drawings/vmlDrawing1.vml" },
      { id: "rId2", kind: "comments", target: "../comments1.xml" },
      {
        id: "rId3",
        kind: "threadedComment",
        target: "../threadedComments/threadedComment1.xml",
      },
    ],
  },
  {
    parts: [
      { path: "xl/drawings/vmlDrawing1.vml", data: VML },
      {
        path: "xl/comments1.xml",
        type: `${TYPE}.comments+xml`,
        data: `<comments xmlns="${NS}"><authors><author>me</author><author>tc=${ROOT}</author></authors><commentList><comment ref="B2" authorId="1"><text><r><rPr><b/><sz val="9"/></rPr><t>on &lt;Acme&gt;</t></r></text></comment><comment ref="C2" authorId="0"><text><t>a note</t></text></comment><comment ref="A3" authorId="0"><text><t>next row</t></text></comment></commentList></comments>`,
      },
      {
        path: "xl/threadedComments/threadedComment1.xml",
        type: "application/vnd.ms-excel.threadedcomments+xml",
        data: `<ThreadedComments xmlns="${TC}"><threadedComment ref="B2" dT="2026-12-01T10:00:00.00" personId="${PERSON}" id="${ROOT}" done="1"><text>@Ann look</text><mentions><mention mentionpersonId="${PERSON}" mentionId="{44444444-4444-4444-4444-444444444444}" startIndex="0" length="4"/></mentions></threadedComment><threadedComment ref="B2" dT="2026-12-02T10:00:00.00" personId="${PERSON}" id="${REPLY}" parentId="${ROOT}"><text>done</text></threadedComment></ThreadedComments>`,
      },
      {
        path: "xl/persons/person.xml",
        type: "application/vnd.ms-excel.person+xml",
        kind: "person",
        data: `<personList xmlns="${TC}"><person displayName="Ann &amp; Co" id="${PERSON}" userId="ann@example.com" providerId="None"/></personList>`,
      },
    ],
  },
];

describe("a line: comments", () => {
  it("notes, threads, replies and persons, with the parts made anew", async () => {
    const out = await again(book(["a", "b"], ...COMMENTED));
    const find = (part: RegExp): string =>
      out.xml(out.names.find((n) => part.test(n)) ?? "");
    const comments = find(/comments\d*\.xml$/);
    expect(comments).toContain("on &lt;Acme&gt;");
    expect(comments).toContain("a note");
    expect(comments).not.toContain("next row");
    const threads = find(/threadedComment\d+\.xml$/);
    expect(threads).toContain(`id="${REPLY}" parentId="${ROOT}"`);
    expect(threads).toContain(`done="1"`);
    expect(find(/person\d*\.xml$/)).toContain(`displayName="Ann &amp; Co"`);
    const vml = find(/\.vml$/);
    expect(vml).toContain("width:300pt");
    expect(vml).toContain(`fillcolor="#ffffcc"`);
    expect(vml).toContain("<x:Anchor>2, 15, 0, 2, 4, 15, 5, 4</x:Anchor>");
    expect(vml.match(/<x:Row>1<\/x:Row>/g)).toHaveLength(2);
    expect(out.xml(MAIN)).toMatch(/<legacyDrawing [^>]*r:id="rId\d+"\/>/);
  });

  it("into the parts that are there, with the box moved to the row", async () => {
    const data = await copy(book(["a", "b"], ...COMMENTED));
    const target = blank();
    const first = await paste(target, data, 2);
    const wb = first.wb;
    expect(pasteLine(wb, TAB, 7, data)).toBe(true);
    wb.commit();
    const bytes = await wb.pkg.bytes(new Date(2026, 0, 1));
    expect(checkXlsx(bytes)).toEqual([]);
    const files = unzip(bytes);
    const all = [...files.keys()];
    expect(all.filter((n) => /comments\d*\.xml$/i.test(n))).toHaveLength(1);
    expect(all.filter((n) => /person\d*\.xml$/.test(n))).toHaveLength(1);
    const vml = files
      .get(all.find((n) => n.endsWith(".vml")) ?? "")
      ?.toString();
    expect(vml).toContain("<x:Anchor>2, 15, 5, 2, 4, 15, 10, 4</x:Anchor>");
    const ids = [...(vml ?? "").matchAll(/id="(_x0000_s\d+)"/g)].map(
      (m) => m[1],
    );
    expect(new Set(ids).size).toBe(4);
    const threads = files
      .get(all.find((n) => /threadedComment\d+\.xml$/.test(n)) ?? "")
      ?.toString();
    const threadIds = [...(threads ?? "").matchAll(/ id="([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(new Set(threadIds).size).toBe(4);
    const roots = [...(threads ?? "").matchAll(/parentId="([^"]+)"/g)];
    expect(threadIds).toContain(roots[1]?.[1]);
    expect(roots[1]?.[1]).not.toBe(ROOT);
  });

  it("a cell that has a comment keeps it", async () => {
    const data = await copy(book(["a", "b"], ...COMMENTED));
    const out = await paste(book([], ...COMMENTED), data);
    expect(out.xml("xl/comments1.xml").match(/ref="B2"/g)).toHaveLength(1);
    expect(
      out.xml("xl/drawings/vmlDrawing1.vml").match(/<v:shape /g),
    ).toHaveLength(2);
  });
});

/** What Remove does to row 2 itself: its cells and whatever hangs on them alone are gone. */
async function clearRow(bytes: Uint8Array): Promise<Uint8Array> {
  const pkg = await Package.open(bytes);
  const drop = (part: RegExp, what: RegExp): void => {
    for (const name of pkg.names().filter((n) => part.test(n)))
      pkg.setText(name, pkg.text(name).replace(what, ""));
  };
  drop(/sheet1\.xml$/, /<row r="2".*?<\/row>/g);
  drop(/comments1\.xml$/, /<comment ref="[A-Z]+2".*?<\/comment>/g);
  drop(
    /threadedComment1\.xml$/,
    /<threadedComment ref="[A-Z]+2".*?<\/threadedComment>/g,
  );
  drop(
    /\.vml$/,
    /<v:shape [^>]*>(?:(?!<\/v:shape>).)*<x:Row>1<\/x:Row>.*?<\/v:shape>/g,
  );
  return pkg.bytes(new Date(2026, 0, 1));
}

describe("a line: back into the file it left", () => {
  it("is the same line, with the parts and persons that are there", async () => {
    const source = book(["a", "b"], ...COMMENTED);
    const cleared = await clearRow(source);
    expect(await copy(cleared)).not.toContain("a note");
    const out = await again(source, cleared);
    const count = (part: RegExp): number =>
      out.names.filter((n) => part.test(n)).length;
    expect(count(/comments1\.xml$/)).toBe(1);
    expect(count(/threadedComment\d+\.xml$/)).toBe(1);
    expect(count(/person\d*\.xml$/)).toBe(1);
    expect(count(/\.vml$/)).toBe(1);
    expect(out.xml("xl/threadedComments/threadedComment1.xml")).toContain(
      `id="${ROOT}"`,
    );
  });
});

describe("a line: what is not a copy", () => {
  it.each<[string, (good: Record<string, unknown>) => unknown]>([
    ["a later version", (g) => ({ ...g, v: 2 })],
    ["no cells", (g) => ({ ...g, cells: undefined })],
    ["a list", () => []],
    ["null", () => null],
    [
      "a column that is text",
      (g) => ({ ...g, cells: [{ col: "1", style: 0 }] }),
    ],
    [
      "a style that is not there",
      (g) => ({ ...g, cells: [{ col: 1, style: 9 }] }),
    ],
    [
      "an element no format has",
      (g) => ({
        ...g,
        styles: [
          {
            num: { id: 0 },
            font: { n: "font", c: [{ n: "script" }] },
            fill: { n: "fill" },
            border: { n: "border" },
          },
        ],
      }),
    ],
    [
      "a number that is markup",
      (g) => ({
        ...g,
        cells: [{ col: 1, style: 0, value: { t: "n", v: "1</v>" } }],
      }),
    ],
    [
      "a character XML cannot hold",
      (g) => ({ ...g, links: [{ left: 1, right: 1, url: "a\u0001" }] }),
    ],
  ])("%s: false, and nothing changes", async (_, spoil) => {
    const good = JSON.parse(await copy(book(["a"]))) as Record<string, unknown>;
    const wb = await open(blank());
    expect(pasteLine(wb, TAB, 2, JSON.stringify(spoil(good)))).toBe(false);
    expect(wb.changed).toBe(false);
    expect(wb.styles.text).toBe(
      unzip(blank()).get("xl/styles.xml")?.toString("utf8"),
    );
  });

  it("text that is no JSON", async () => {
    const wb = await open(blank());
    expect(pasteLine(wb, TAB, 2, "{")).toBe(false);
    expect(wb.changed).toBe(false);
  });

  it("markup in text stays text", async () => {
    const good = JSON.parse(await copy(book(["a"]))) as {
      cells: unknown[];
    };
    const evil = `"/><x>`;
    const data = JSON.stringify({
      ...good,
      cells: [{ col: 1, style: 0, formula: { text: evil } }],
      links: [{ left: 1, right: 1, url: evil, display: evil }],
      notes: [
        {
          col: 1,
          author: evil,
          text: [{ t: evil }],
          box: {
            anchor: [1, 2, 0, 1, 2, 3, 4, 5],
            style: evil,
            visible: false,
          },
        },
      ],
    });
    await paste(blank(), data);
  });
});

describe("a line: what other programs write can always be pasted", () => {
  it("loose numbers, booleans, errors, ids and a format that is gone", async () => {
    const source = book(
      [
        { raw: { inner: "<v> +5.50 </v>" } },
        { raw: { t: "b", inner: "<v>TRUE</v>" } },
        { raw: { t: "e", inner: "<v>#n/a here</v>" } },
        { raw: { t: "str", inner: `<f>"a"</f><v>a_x000D_</v>` } },
        { v: 1, s: OWN },
      ],
      {
        rels: [
          { id: "rId3", kind: "threadedComment", target: "../threaded1.xml" },
        ],
      },
      {
        xfs: [
          `<xf numFmtId="200" fontId="0" fillId="0" borderId="0" xfId="0"/>`,
        ],
        parts: [
          {
            path: "xl/threaded1.xml",
            type: "application/vnd.ms-excel.threadedcomments+xml",
            data: `<ThreadedComments xmlns="${TC}"><threadedComment ref="A2" personId="p1" id="t1"><text>hi</text><mentions><mention mentionpersonId="p1" mentionId="m1" startIndex="x" length="-1"/></mentions></threadedComment></ThreadedComments>`,
          },
        ],
      },
    );
    const out = await again(source);
    const xml = out.xml(MAIN);
    expect(cellOf(xml, "A2")).toContain("<v>5.5</v>");
    expect(cellOf(xml, "B2")).toContain("<v>1</v>");
    expect(cellOf(xml, "D2")).toContain("<v>a_x000D_</v>");
  });

  it("an unknown kind of value is refused", async () => {
    const good = JSON.parse(await copy(book(["a"]))) as object;
    const wb = await open(blank());
    const data = JSON.stringify({
      ...good,
      cells: [{ col: 1, style: 0, value: { t: "constructor", v: "x" } }],
    });
    expect(pasteLine(wb, TAB, 2, data)).toBe(false);
  });

  it("an internal link written as a relationship stays one", async () => {
    const source = book(["a"], {
      after: `<hyperlinks><hyperlink ref="A2" r:id="rId1"/></hyperlinks>`,
      rels: [
        { id: "rId1", kind: "hyperlink", target: "#Other!A1", external: true },
      ],
    });
    const out = await again(source);
    expect(out.xml(MAIN)).not.toContain("location=");
    expect(out.xml("xl/worksheets/_rels/sheet1.xml.rels")).toContain(
      `Target="#Other!A1"`,
    );
  });

  it("a thread does not go onto a cell that has a note of its own", async () => {
    const data = await copy(book(["a", "b"], ...COMMENTED));
    const target = book(
      [],
      {
        rels: [{ id: "rId2", kind: "comments", target: "../comments1.xml" }],
      },
      {
        parts: [
          {
            path: "xl/comments1.xml",
            type: `${TYPE}.comments+xml`,
            data: `<comments xmlns="${NS}"><authors><author>x</author></authors><commentList><comment ref="B2" authorId="0"><text><t>mine</t></text></comment></commentList></comments>`,
          },
        ],
      },
    );
    const out = await paste(target, data);
    expect(out.names.filter((n) => n.includes("threadedComment"))).toEqual([]);
    expect(out.xml("xl/comments1.xml")).toContain("mine");
  });
});
