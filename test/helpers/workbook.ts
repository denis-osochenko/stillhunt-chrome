// Small .xlsx files written as raw parts, to test what happens to things Stillhunt never writes itself.
import { buildZip } from "./xlsx";

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006";
const SHEET_ML = "application/vnd.openxmlformats-officedocument.spreadsheetml.";

type RawValue = string | number | boolean | null;
/** A text starting with "=" is a formula, `null` a missing cell; `s` is a style index. */
export type RawCell =
  | RawValue
  | { v: RawValue; s?: number; /** A formula with result `v`. */ f?: string };

export interface RawSheet {
  name: string;
  rows?: RawCell[][];
  /** Replaces `rows`: the content of `sheetData`. */
  data?: string;
  /** Elements before and after `sheetData`. */
  before?: string;
  after?: string;
  /** Relationship type and target part; ids are rId1, rId2, … */
  rels?: [type: string, target: string][];
}

export interface RawBook {
  sheets: RawSheet[];
  /** Writes the workbook in the Strict Open XML namespace. */
  strict?: boolean;
  /** The content of `definedNames`. */
  names?: string;
  /** `workbookPr` and other elements before `sheets`. */
  workbook?: string;
  styles?: string;
  /** Path without the leading slash: content and content type. */
  parts?: Record<string, [content: string, type: string]>;
}

const escape = (s: string): string =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

const cell = (raw: RawCell, r: number, c: number): string => {
  if (raw === null) return "";
  const { v, s, f } =
    typeof raw === "object" ? raw : { v: raw, s: undefined, f: undefined };
  const at = `r="${String.fromCharCode(65 + c)}${r}"${s ? ` s="${s}"` : ""}`;
  const formula = f === undefined ? "" : `<f>${escape(f)}</f>`;
  if (v === null) return `<c ${at}>${formula}</c>`;
  if (typeof v === "number") return `<c ${at}>${formula}<v>${v}</v></c>`;
  if (typeof v === "boolean")
    return `<c ${at} t="b">${formula}<v>${v ? 1 : 0}</v></c>`;
  if (f !== undefined)
    return `<c ${at} t="str">${formula}<v>${escape(v)}</v></c>`;
  if (v.startsWith("="))
    return `<c ${at}><f>${escape(v.slice(1))}</f><v>0</v></c>`;
  return `<c ${at} t="inlineStr"><is><t xml:space="preserve">${escape(v)}</t></is></c>`;
};

const rowsXml = (rows: RawCell[][]): string =>
  rows
    .map(
      (row, i) =>
        `<row r="${i + 1}">${row.map((v, c) => cell(v, i + 1, c)).join("")}</row>`,
    )
    .join("");

const relsXml = (list: [string, string][]): string =>
  `<Relationships xmlns="${PKG}/relationships">${list
    .map(
      ([type, target], i) =>
        `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${target}"/>`,
    )
    .join("")}</Relationships>`;

export function rawBook(book: RawBook): Uint8Array {
  const files: Record<string, string> = {};
  const types: string[] = [];
  const add = (path: string, content: string, type: string): void => {
    files[path] = content;
    types.push(`<Override PartName="/${path}" ContentType="${type}"/>`);
  };
  const rels: [string, string][] = book.sheets.map((_, i) => [
    "worksheet",
    `/xl/worksheets/sheet${i + 1}.xml`,
  ]);
  if (book.styles !== undefined) {
    add(
      "xl/styles.xml",
      `<styleSheet xmlns="${MAIN}">${book.styles}</styleSheet>`,
      `${SHEET_ML}styles+xml`,
    );
    rels.push(["styles", "/xl/styles.xml"]);
  }
  for (const [path, [content, type]] of Object.entries(book.parts ?? {})) {
    add(path, content, type);
    if (path === "xl/calcChain.xml") rels.push(["calcChain", `/${path}`]);
    if (path === "xl/theme/theme1.xml") rels.push(["theme", `/${path}`]);
  }
  book.sheets.forEach((s, i) => {
    const path = `xl/worksheets/sheet${i + 1}.xml`;
    add(
      path,
      `<worksheet xmlns="${MAIN}" xmlns:r="${REL}">${s.before ?? ""}<sheetData>${s.data ?? rowsXml(s.rows ?? [])}</sheetData>${s.after ?? ""}</worksheet>`,
      `${SHEET_ML}worksheet+xml`,
    );
    if (s.rels)
      files[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = relsXml(s.rels);
  });
  const names = book.names ? `<definedNames>${book.names}</definedNames>` : "";
  add(
    "xl/workbook.xml",
    `<workbook xmlns="${book.strict ? "http://purl.oclc.org/ooxml/spreadsheetml/main" : MAIN}" xmlns:r="${REL}">${book.workbook ?? ""}<sheets>${book.sheets
      .map(
        (s, i) =>
          `<sheet name="${escape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
      )
      .join("")}</sheets>${names}</workbook>`,
    `${SHEET_ML}sheet.main+xml`,
  );
  files["xl/_rels/workbook.xml.rels"] = relsXml(rels);
  files["_rels/.rels"] = relsXml([["officeDocument", "/xl/workbook.xml"]]);
  files["[Content_Types].xml"] =
    `<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${types.join("")}</Types>`;
  return buildZip(
    Object.entries(files).map(([name, data]) => ({ name, data })),
  );
}
