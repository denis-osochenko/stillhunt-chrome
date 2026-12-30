import { describe, expect, it } from "vitest";
import {
  FIRST_OWN_STYLE,
  makeBook,
  solidFill,
  type BookSpec,
  type SheetSpec,
} from "@@/test/fakes/excel/make-book";
import { unzip } from "@@/test/helpers/check-xlsx";
import {
  MAIN,
  TAB,
  NS,
  TC,
  TYPE,
  open,
  book,
  blank,
  type Pasted,
  paste,
  copy,
  again,
  cellOf,
  COMMENTED,
} from "@@/test/helpers/line-book";
import { Package } from "../package";
import { pasteLine } from "./line-copy";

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
          {
            path: "xl/persons/person.xml",
            type: "application/vnd.ms-excel.person+xml",
            kind: "person",
            data: `<personList xmlns="${TC}"><person displayName="P" id="p1"/></personList>`,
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

const styleXml = (p: Pasted, style: number): string =>
  /<cellXfs[^>]*>(.*)<\/cellXfs>/
    .exec(p.xml("xl/styles.xml"))?.[1]
    ?.match(/<xf [^>]*?(?:\/>|>.*?<\/xf>)/g)?.[style] ?? "";

describe("a line: number formats that depend on the region", () => {
  const xf = (id: number): string =>
    `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`;
  const fmt = (id: number, code: string): string =>
    `<numFmt numFmtId="${id}" formatCode="${code}"/>`;
  const formatOf = (p: Pasted, col: number): string =>
    /numFmtId="(\d+)"/.exec(
      styleXml(p, p.wb.sheet(MAIN).styleAt(2, col)),
    )?.[1] ?? "";

  it.each([
    [14, "m/d/yyyy"],
    [22, "m/d/yyyy h:mm"],
  ])("built-in %i and a custom %s stay apart", async (id, code) => {
    const both: Partial<BookSpec> = {
      numFmts: [fmt(164, code)],
      xfs: [xf(164), xf(id)],
    };
    const source = book(
      [
        { v: 46000, s: OWN },
        { v: 46000, s: OWN + 1 },
      ],
      {},
      both,
    );
    const same = await again(source, blank(both));
    expect([formatOf(same, 1), formatOf(same, 2)]).toEqual(["164", `${id}`]);
    const fresh = await again(source);
    expect(formatOf(fresh, 1)).not.toBe(`${id}`);
    expect(formatOf(fresh, 2)).toBe(`${id}`);
    expect(fresh.xml("xl/styles.xml")).toContain(`formatCode="${code}"`);
    // A file that has only one of the two does not lend it to the other.
    const custom = await again(
      source,
      blank({ numFmts: [fmt(170, code)], xfs: [xf(170)] }),
    );
    expect([formatOf(custom, 1), formatOf(custom, 2)]).toEqual([
      "170",
      `${id}`,
    ]);
    const builtin = await again(source, blank({ xfs: [xf(id)] }));
    expect(formatOf(builtin, 1)).not.toBe(`${id}`);
    expect(formatOf(builtin, 2)).toBe(`${id}`);
  });

  it("a built-in format without a code keeps its number", async () => {
    const source = book([{ v: 5, s: OWN }], {}, { xfs: [xf(44)] });
    const out = await again(source);
    expect(formatOf(out, 1)).toBe("44");
    // Excel may write its own code for the number; the look is still that of 44.
    const defined = await paste(
      blank({ numFmts: [fmt(44, "_($* #,##0.00_)")], xfs: [xf(44)] }),
      await copy(source),
    );
    expect(formatOf(defined, 1)).toBe("44");
  });

  it("goes by its code where the file has redefined the number", async () => {
    const source = book([{ v: 46000, s: OWN }], {}, { xfs: [xf(14)] });
    const out = await paste(
      blank({ numFmts: [fmt(14, "0.00")] }),
      await copy(source),
    );
    expect(out.wb.styles.numberFormat(out.wb.sheet(MAIN).styleAt(2, 1))).toBe(
      "m/d/yyyy",
    );
  });
});

it("a link with an address keeps its location on another row", async () => {
  const source = book(["a"], {
    after: `<hyperlinks><hyperlink ref="A2" r:id="rId1" location="A2"/></hyperlinks>`,
    rels: [
      {
        id: "rId1",
        kind: "hyperlink",
        target: "https://a.example/",
        external: true,
      },
    ],
  });
  const out = await paste(blank(), await copy(source), 9);
  expect(out.xml(MAIN)).toContain(`ref="A9"`);
  expect(out.xml(MAIN)).toContain(`location="A2"`);
});

it("an array formula whose area does not reach its cell is one cell", async () => {
  const source = book([
    "a",
    "b",
    { f: `<f t="array" ref="A2:B2">1+1</f>`, v: 2 },
  ]);
  const out = await again(source);
  expect(out.xml(MAIN)).toContain(`<f t="array" ref="C2">1+1</f>`);
});

describe("a line: values of a wrong form", () => {
  const def = {
    num: { code: "0" },
    font: { n: "font" },
    fill: { n: "fill" },
    border: { n: "border" },
  };
  it.each<[string, object]>([
    ["a merge of one cell", { merges: [{ left: 2, right: 2 }] }],
    ["a merge backwards", { merges: [{ left: 3, right: 2 }] }],
    ["a height that is no number", { look: { ht: "tall" } }],
    ["hidden that is no flag", { look: { hidden: "yes" } }],
    ["an outline level of 9", { look: { outlineLevel: "9" } }],
    ["a link backwards", { links: [{ left: 3, right: 1 }] }],
    ["a column past the last", { links: [{ left: 1, right: 16385 }] }],
    [
      "an array past the last column",
      { cells: [{ col: 2, style: 0, formula: { text: "1", array: 16383 } }] },
    ],
    [
      "a font size that is no number",
      {
        styles: [
          { ...def, font: { n: "font", c: [{ n: "sz", a: { val: "big" } }] } },
        ],
      },
    ],
    ["an empty format code", { styles: [{ ...def, num: { code: "" } }] }],
  ])("%s: false", async (_, spoiled) => {
    const good = JSON.parse(await copy(book(["a"]))) as object;
    const wb = await open(blank());
    expect(pasteLine(wb, TAB, 2, JSON.stringify({ ...good, ...spoiled }))).toBe(
      false,
    );
    expect(wb.changed).toBe(false);
  });

  it("a file that has them still gives a copy that pastes", async () => {
    const source = book(
      [{ v: 1, s: OWN }],
      {
        rowAttrs: { 2: `ht="tall" hidden="yes" outlineLevel="9"` },
        after: `<mergeCells count="1"><mergeCell ref="C2"/></mergeCells>`,
      },
      {
        fills: [],
        numFmts: [`<numFmt numFmtId="170" formatCode=""/>`],
        xfs: [`<xf numFmtId="170" fontId="0" fillId="0" borderId="0"/>`],
      },
    );
    const pkg = await Package.open(source);
    pkg.setText(
      "xl/styles.xml",
      pkg.text("xl/styles.xml").replace(`<sz val="11"/>`, `<sz val="big"/>`),
    );
    const data = await copy(await pkg.bytes(new Date(2026, 0, 1)));
    await paste(blank(), data);
  });
});
