import { describe, expect, it } from "vitest";
import { STYLES_XML, sheetDataXml, type Value } from "@@/test/helpers/xlsx";
import type { Cell } from "@/tracker/parse";
import { UnsafeRows } from "./refs";
import { rewriteRows, type RowsPlan } from "./sheet-rows";
import { StyleSheet } from "./styles";
import { attr, elementChildren, parseXml, serializeXml } from "./xml";

function sheetData(rows: Value[][]): ReturnType<typeof parseXml> {
  return parseXml(`<worksheet xmlns="x">${sheetDataXml(rows)}</worksheet>`);
}

function run(rows: Value[][], plan: Omit<RowsPlan, "base">): string {
  const doc = sheetData(rows);
  const sd = doc.root.children.find((c) => c.kind === "el") as ReturnType<
    typeof parseXml
  >["root"];
  rewriteRows(
    sd,
    { base: rows as Cell[][], ...plan },
    new StyleSheet(parseXml(STYLES_XML)),
  );
  return serializeXml(doc);
}

const BASE: Value[][] = [
  ["Company", "Status"],
  ["Acme", "Rejected"],
  ["Globex", "Offer"],
];

describe("sheet-rows: writing a table into a sheet (excel PRD §5, §9)", () => {
  it("renumbers moved rows and keeps their cells, rewriting only what changed", () => {
    const out = run(BASE, {
      next: [BASE[0] ?? [], BASE[2] ?? [], BASE[1] ?? []] as Cell[][],
      origin: [0, 2, 1],
    });
    expect(out).toContain(
      '<row r="2"><c r="A2" t="inlineStr"><is><t>Globex</t></is></c><c r="B2" t="inlineStr"><is><t>Offer</t></is></c></row>',
    );
    expect(out).toContain(
      '<row r="3"><c r="A3" t="inlineStr"><is><t>Acme</t></is></c>',
    );
  });

  it("writes a new row with its cells and leaves an all-blank new row out", () => {
    const out = run(BASE, {
      next: [BASE[0] ?? [], ["Initech", "Saved"], ["", ""]] as Cell[][],
      origin: [0, null, null],
    });
    expect(out).toContain(
      '<row r="2"><c r="A2" t="inlineStr"><is><t xml:space="preserve">Initech</t></is></c>',
    );
    expect(out).not.toContain("Acme");
    expect(out).not.toContain('<row r="3"');
  });

  it("refuses a formula cell that is an array formula on a moved row", () => {
    const doc = parseXml(
      '<worksheet xmlns="x"><sheetData><row r="2"><c r="G2"><f t="array" ref="G2">A2:A3</f><v>1</v></c></row></sheetData></worksheet>',
    );
    const sd = doc.root.children.find((c) => c.kind === "el") as ReturnType<
      typeof parseXml
    >["root"];
    expect(() =>
      rewriteRows(
        sd,
        {
          base: [["x"], ["a", "b", "c", "d", "e", "f", 1]] as Cell[][],
          next: [["x"], ["a", "b", "c", "d", "e", "f", 1]] as Cell[][],
          origin: [0, 1],
          shiftFormula: (t) => t,
        },
        new StyleSheet(parseXml(STYLES_XML)),
      ),
    ).toThrow(UnsafeRows);
  });
});

describe("sheet-rows: cells a moved row holds beyond its values (excel PRD §5)", () => {
  /** Rows 2 (Acme, with a styled blank Z2) and 3 (Globex, a value in Y3 and an empty-result formula in Z3). */
  const XML =
    '<worksheet xmlns="x"><sheetData>' +
    '<row r="1"><c r="A1" t="inlineStr"><is><t>Company</t></is></c></row>' +
    '<row r="2"><c r="A2" t="inlineStr"><is><t>Acme</t></is></c><c r="Z2" s="1"/></row>' +
    '<row r="3"><c r="A3" t="inlineStr"><is><t>Globex</t></is></c><c r="Y3"><v>5</v></c>' +
    '<c r="Z3" t="str"><f>A3&amp;""</f><v></v></c></row>' +
    "</sheetData></worksheet>";

  /** True when every cell's address names the row that holds it. */
  function cellRowsMatch(xml: string): boolean {
    return [...xml.matchAll(/<row r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)].every(
      ([, r, body]) =>
        [...(body ?? "").matchAll(/<c r="[A-Z]+(\d+)"/g)].every(
          ([, n]) => n === r,
        ),
    );
  }

  it("renumbers a trailing styled blank and an empty-result formula, and shifts the formula", () => {
    const doc = parseXml(XML);
    const sd = doc.root.children.find((c) => c.kind === "el") as ReturnType<
      typeof parseXml
    >["root"];
    const globex: Cell[] = ["Globex", ...Array<Cell>(23).fill(""), 5];
    const acme: Cell[] = ["Acme"];
    rewriteRows(
      sd,
      {
        base: [["Company"], acme, globex] as Cell[][],
        next: [["Company"], globex, acme] as Cell[][],
        origin: [0, 2, 1],
        shiftFormula: (t) => t.replace("A3", "A2"),
      },
      new StyleSheet(parseXml(STYLES_XML)),
    );
    const out = serializeXml(doc);
    expect(cellRowsMatch(out)).toBe(true);
    expect(out).toContain('<c r="Z3" s="1"/>');
    expect(out).toContain('<c r="Z2" t="str"><f>A2&amp;""</f>');
  });
});

describe("sheet-rows: a date written into a styled cell (excel PRD §9)", () => {
  it("keeps the fill of the cell and sets only its number format to the date format", () => {
    // Style 3 of STYLES_XML is a yellow fill; the blank Updated on cell of a yellow row carries it.
    const doc = parseXml(
      '<worksheet xmlns="x"><sheetData><row r="2"><c r="A2" s="3" t="inlineStr"><is><t>Acme</t></is></c><c r="B2" s="3"/></row></sheetData></worksheet>',
    );
    const sd = elementChildren(doc.root, "sheetData")[0] as ReturnType<
      typeof parseXml
    >["root"];
    const styles = new StyleSheet(parseXml(STYLES_XML));
    rewriteRows(
      sd,
      {
        base: [
          ["Company", ""],
          ["Acme", ""],
        ] as Cell[][],
        next: [
          ["Company", ""],
          ["Acme", "2026-03-10"],
        ] as Cell[][],
        origin: [0, 1],
        dateCols: new Set([1]),
      },
      styles,
    );
    const row = elementChildren(sd, "row")[0] as ReturnType<
      typeof parseXml
    >["root"];
    const cell = elementChildren(row, "c").find(
      (c) => attr(c, "r") === "B2",
    ) as ReturnType<typeof parseXml>["root"];
    const style = Number(attr(cell, "s"));
    expect(styles.fillHex(style)?.toUpperCase()).toBe("#FFFF00");
    expect(styles.isDateStyle(style)).toBe(true);
  });
});
