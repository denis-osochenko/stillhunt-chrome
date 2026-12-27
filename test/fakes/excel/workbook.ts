/** Small `.xlsx` files for tests, as Excel writes them. */
import type { Cell } from "@/tracker/parse";
import { encodeText } from "@/backends/excel/xlsx/xml";
import { Package } from "@/backends/excel/xlsx/package";
import { cellName } from "@/backends/excel/xlsx/refs";

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006";
const TYPE = "application/vnd.openxmlformats-officedocument";

/** A cell with more than a value: a formula, a style. */
export interface RichCell {
  v?: Cell;
  /** The formula, as text or as a whole `<f>` element. */
  f?: string;
  s?: number;
}

export interface SheetSpec {
  title: string;
  rows?: (Cell | RichCell)[][];
  /** XML before and after the cells, in the order the format asks for. */
  before?: string;
  after?: string;
  /** Relationships by ID: the type's last word and the target, `http…` for an address. */
  rels?: Record<string, [type: string, target: string]>;
}

export interface BookSpec {
  sheets: SheetSpec[];
  /** XML in the workbook part after the list of tabs, such as `definedNames`. */
  workbook?: string;
  workbookPr?: string;
  /** What stands in `styleSheet`. */
  styles?: string;
  /** More parts: name, content type, XML. */
  parts?: Record<string, [contentType: string, xml: string]>;
  /** More relationships of the workbook. */
  rels?: Record<string, [type: string, target: string]>;
}

const cellXml = (cell: Cell | RichCell, row: number, col: number): string => {
  const c: RichCell =
    cell !== null && typeof cell === "object" ? cell : { v: cell };
  const v = c.v ?? "";
  const f =
    c.f === undefined
      ? ""
      : c.f.startsWith("<")
        ? c.f
        : `<f>${encodeText(c.f)}</f>`;
  if (v === "" && f === "" && c.s === undefined) return "";
  const head = `<c r="${cellName(row, col)}"${c.s === undefined ? "" : ` s="${c.s}"`}`;
  if (v === "") return `${head}>${f}</c>`;
  if (typeof v === "number") return `${head}>${f}<v>${v}</v></c>`;
  if (typeof v === "boolean")
    return `${head} t="b">${f}<v>${Number(v)}</v></c>`;
  return f
    ? `${head} t="str">${f}<v>${encodeText(v)}</v></c>`
    : `${head} t="inlineStr"><is><t xml:space="preserve">${encodeText(v)}</t></is></c>`;
};

const relationships = (rels: Record<string, [string, string]>): string =>
  `<Relationships xmlns="${PKG}/relationships">${Object.entries(rels)
    .map(
      ([id, [type, target]]) =>
        `<Relationship Id="${id}" Type="${REL}/${type}" Target="${encodeText(target)}"${/^(https?|mailto):/.test(target) ? ' TargetMode="External"' : ""}/>`,
    )
    .join("")}</Relationships>`;

export function workbookPackage(spec: BookSpec): Package {
  const parts: Record<string, string> = {};
  const types: string[] = [
    `<Override PartName="/xl/workbook.xml" ContentType="${TYPE}.spreadsheetml.sheet.main+xml"/>`,
  ];
  const rels: Record<string, [string, string]> = { ...spec.rels };
  spec.sheets.forEach((sheet, i) => {
    const name = `xl/worksheets/sheet${i + 1}.xml`;
    rels[`rId${i + 1}`] = ["worksheet", `worksheets/sheet${i + 1}.xml`];
    types.push(
      `<Override PartName="/${name}" ContentType="${TYPE}.spreadsheetml.worksheet+xml"/>`,
    );
    const rows = (sheet.rows ?? []).map(
      (cells, r) =>
        `<row r="${r + 1}">${cells.map((c, k) => cellXml(c, r + 1, k + 1)).join("")}</row>`,
    );
    parts[name] =
      `<worksheet xmlns="${MAIN}" xmlns:r="${REL}">${sheet.before ?? ""}<sheetData>${rows.join("")}</sheetData>${sheet.after ?? ""}</worksheet>`;
    if (sheet.rels)
      parts[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = relationships(
        sheet.rels,
      );
  });
  if (spec.styles !== undefined) {
    parts["xl/styles.xml"] =
      `<styleSheet xmlns="${MAIN}">${spec.styles}</styleSheet>`;
    rels.rIdStyles = ["styles", "styles.xml"];
    types.push(
      `<Override PartName="/xl/styles.xml" ContentType="${TYPE}.spreadsheetml.styles+xml"/>`,
    );
  }
  for (const [name, [contentType, xml]] of Object.entries(spec.parts ?? {})) {
    parts[name] = xml;
    types.push(`<Override PartName="/${name}" ContentType="${contentType}"/>`);
  }
  parts["xl/workbook.xml"] =
    `<workbook xmlns="${MAIN}" xmlns:r="${REL}">${spec.workbookPr ?? ""}<sheets>${spec.sheets
      .map(
        (s, i) =>
          `<sheet name="${encodeText(s.title).replace(/"/g, "&quot;")}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
      )
      .join("")}</sheets>${spec.workbook ?? ""}</workbook>`;
  parts["xl/_rels/workbook.xml.rels"] = relationships(rels);
  parts["_rels/.rels"] = relationships({
    rId1: ["officeDocument", "xl/workbook.xml"],
  });
  parts["[Content_Types].xml"] =
    `<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="vml" ContentType="${TYPE}.vmlDrawing"/>${types.join("")}</Types>`;
  return Package.create(parts);
}

export const workbookBytes = (spec: BookSpec): Promise<Uint8Array> =>
  workbookPackage(spec).bytes();
