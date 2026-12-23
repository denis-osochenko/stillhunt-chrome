import { describe, expect, it } from "vitest";
import { STYLES_XML, sheetDataXml, type Value } from "@@/test/helpers/xlsx";
import type { Cell } from "@/tracker/parse";
import { UnsafeRows } from "./refs";
import { rewriteRows, type RowsPlan } from "./sheet-rows";
import { StyleSheet } from "./styles";
import { parseXml, serializeXml } from "./xml";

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
