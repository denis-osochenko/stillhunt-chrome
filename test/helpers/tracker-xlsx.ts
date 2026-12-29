/** A tracker with four jobs, for the tests of row moves and content checks. */
import type { RowMove } from "@/backends/excel/ooxml/refs";
import { Workbook } from "@/backends/excel/ooxml/workbook";
import { serializeXml } from "@/backends/excel/ooxml/xml";
import { REL_NS, simpleXlsx, type SimpleXlsx } from "./xlsx";

export const LAST_JOB = 5;

export const text = (value: string, ref: string) =>
  `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;

/** A header and the jobs J2 to J5; `cells` adds to a row, `more` adds rows. */
export function jobRows(cells: Record<number, string> = {}, more = ""): string {
  let out = `<row r="1">${text("Company", "A1")}${cells[1] ?? ""}</row>`;
  for (let r = 2; r <= LAST_JOB; r++)
    out += `<row r="${r}">${text(`J${r}`, `A${r}`)}${cells[r] ?? ""}</row>`;
  return out + more;
}

export interface Tracker {
  rows?: string;
  tail?: string;
  notes?: string;
  notesTail?: string;
  extra?: SimpleXlsx["extra"];
}

export async function tracker(of: Tracker = {}) {
  const wb = await Workbook.open(
    await simpleXlsx({
      sheets: [
        {
          title: "Tracker",
          rowsXml: of.rows ?? jobRows(),
          tail: of.tail,
        },
        { title: "Notes", rowsXml: of.notes ?? "", tail: of.notesTail },
      ],
      extra: of.extra,
    }),
  );
  const main = wb.sheets[0];
  const notes = wb.sheets[1];
  if (!main || !notes) throw new Error("No sheets.");
  return { wb, main, notes };
}

export const rels = (...targets: [kind: string, target: string][]) =>
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  targets
    .map(
      ([kind, target], i) =>
        `<Relationship Id="rId${i + 1}" Type="${REL_NS}/${kind}" Target="${target}"/>`,
    )
    .join("") +
  "</Relationships>";

export const partText = (wb: Workbook, path: string) =>
  serializeXml(wb.parts.xml(path));

/** Jobs 2,3,4,5 go to 5,4,3,2; with a new row (at 2) to 6,5,4,3. */
export function reversed(inserted = 0): RowMove {
  return {
    sheet: "Tracker",
    lastJob: LAST_JOB,
    inserted,
    to: (row) => (row >= 2 && row <= LAST_JOB ? 7 - row + inserted : row),
  };
}
