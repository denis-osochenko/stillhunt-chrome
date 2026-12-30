/** Books for the tests of a deleted or inserted row: the tab of the line and one beside it. */
import { expect } from "vitest";
import { checkXlsx, unzip } from "@@/test/helpers/check-xlsx";
import { deleteLine, insertLine } from "@/backends/excel/ooxml/line";
import { Package } from "@/backends/excel/ooxml/package";
import { Workbook } from "@/backends/excel/ooxml/workbook";
import { makeBook, type BookSpec, type SheetSpec } from "./make-book";

export const DATA = "xl/worksheets/sheet1.xml";
export const SIDE = "xl/worksheets/sheet2.xml";

export interface LineOpts {
  data?: Partial<SheetSpec>;
  side?: Partial<SheetSpec>;
  book?: Partial<BookSpec>;
}

/** Six rows, `a1` to `a6`, in the tab the line is changed in. */
export const sixRows = (): string[][] =>
  [1, 2, 3, 4, 5, 6].map((r) => [`a${r}`, `b${r}`]);

export function lineBook(o: LineOpts): Uint8Array {
  return makeBook({
    sheets: [
      { name: "Data", rows: sixRows(), ...o.data },
      { name: "Side", rows: [["y"]], ...o.side },
    ],
    ...o.book,
  });
}

export type Op = "delete" | "insert";

/** The parts of the book after the change; the file is checked before and after. */
export async function changed(
  op: Op,
  row: number,
  o: LineOpts,
): Promise<(path: string) => string> {
  const bytes = lineBook(o);
  expect(checkXlsx(bytes)).toEqual([]);
  const wb = new Workbook(await Package.open(bytes));
  const change = op === "delete" ? deleteLine : insertLine;
  change(wb, { title: "Data", path: DATA }, row);
  wb.commit();
  const out = await wb.pkg.bytes(new Date(2026, 0, 1));
  expect(checkXlsx(out)).toEqual([]);
  const files = unzip(out);
  return (path) => files.get(path)?.toString("utf8") ?? "";
}

export const refused = (op: Op, row: number, o: LineOpts): Promise<string> =>
  changed(op, row, o).then(
    () => "accepted",
    (e: unknown) => String((e as { what?: string }).what ?? e),
  );

/** What follows the rows of a tab. */
export const tail = (xml: string): string =>
  xml.slice(xml.indexOf("</sheetData>") + 12, -"</worksheet>".length);

export const formulas = (xml: string): Record<string, string> =>
  Object.fromEntries(
    [...xml.matchAll(/<c r="(\w+)"[^>]*><f[^>]*>([^<]*)<\/f>/g)].map((m) => [
      m[1],
      m[2],
    ]),
  );
