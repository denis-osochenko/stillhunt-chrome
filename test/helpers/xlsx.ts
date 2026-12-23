/**
 * Builds small .xlsx files for the codec tests, with fflate: sheets of plain
 * values, or sheets given as raw worksheet XML (formulas, comments, rules).
 */
import { zipSync, strToU8 } from "fflate";

export type Value = string | number | boolean | null;

export interface SheetSpec {
  name: string;
  /** Rows of values (row 1 first). Ignored when `xml` is given. */
  rows?: Value[][];
  /** The whole worksheet XML (sheetData and everything else included). */
  xml?: string;
  /** Extra worksheet children placed after sheetData (raw XML). */
  after?: string;
}

const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RNS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const CT_WS =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";

/** Column letters of a 0-based index. */
export function letters(col0: number): string {
  let n = col0 + 1;
  let out = "";
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The <sheetData> of plain values: numbers as numbers, text as inline strings; `styleOf` gives a cell's style index. */
export function sheetDataXml(
  rows: Value[][],
  styleOf?: (r: number, c: number) => number | undefined,
): string {
  const body = rows
    .map((row, r) => {
      const cells = row
        .map((v, c) => {
          if (v === null) return "";
          const ref = `${letters(c)}${r + 1}`;
          const s = styleOf?.(r, c);
          const sa = s === undefined ? "" : ` s="${s}"`;
          if (typeof v === "number")
            return `<c r="${ref}"${sa}><v>${v}</v></c>`;
          if (typeof v === "boolean")
            return `<c r="${ref}"${sa} t="b"><v>${v ? 1 : 0}</v></c>`;
          return `<c r="${ref}"${sa} t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  return `<sheetData>${body}</sheetData>`;
}

/** A worksheet document with the given sheetData and trailing children. */
export function worksheetXml(
  sheetData: string,
  after = "",
  before = "",
): string {
  return `${DECL}<worksheet xmlns="${NS}" xmlns:r="${RNS}">${before}${sheetData}${after}</worksheet>`;
}

/** The styles part: 0 plain, 1 date (yyyy-mm-dd), 2 bold header, 3 yellow fill; dxf 0 is red fill. */
export const STYLES_XML =
  `${DECL}<styleSheet xmlns="${NS}">` +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '<dxfs count="1"><dxf><fill><patternFill patternType="solid"><bgColor rgb="FFFF0000"/></patternFill></fill></dxf></dxfs>' +
  "</styleSheet>";

/**
 * A zip of an .xlsx with the given sheets (the first is the first tab), the
 * standard styles, and any `extra` parts (path → text) added or replacing
 * generated ones. A `rels` override is for the workbook's own relationships.
 */
export function xlsxFiles(
  sheets: SheetSpec[],
  extra: Record<string, string | Uint8Array> = {},
  opts: {
    workbookExtra?: string;
    workbookRelsExtra?: string;
    contentTypesExtra?: string;
    sst?: string[];
  } = {},
): Record<string, Uint8Array> {
  const parts: Record<string, string | Uint8Array> = {};
  const overrides = sheets
    .map(
      (_s, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${CT_WS}"/>`,
    )
    .join("");
  parts["[Content_Types].xml"] =
    `${DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${overrides}${opts.contentTypesExtra ?? ""}</Types>`;
  parts["_rels/.rels"] =
    `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const sheetEls = sheets
    .map(
      (s, i) =>
        `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
    )
    .join("");
  parts["xl/workbook.xml"] =
    `${DECL}<workbook xmlns="${NS}" xmlns:r="${RNS}"><sheets>${sheetEls}</sheets>${opts.workbookExtra ?? ""}<calcPr calcId="191029"/></workbook>`;
  const sheetRels = sheets
    .map(
      (_s, i) =>
        `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join("");
  const n = sheets.length;
  parts["xl/_rels/workbook.xml.rels"] =
    `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetRels}<Relationship Id="rId${n + 1}" Type="${REL}/styles" Target="styles.xml"/>${opts.sst ? `<Relationship Id="rId${n + 2}" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/>` : ""}${opts.workbookRelsExtra ?? ""}</Relationships>`;
  parts["xl/styles.xml"] = STYLES_XML;
  if (opts.sst) {
    parts["xl/sharedStrings.xml"] =
      `${DECL}<sst xmlns="${NS}" count="${opts.sst.length}" uniqueCount="${opts.sst.length}">${opts.sst.map((t) => `<si><t>${esc(t)}</t></si>`).join("")}</sst>`;
  }
  sheets.forEach((s, i) => {
    const data =
      s.xml ?? worksheetXml(sheetDataXml(s.rows ?? []), s.after ?? "");
    parts[`xl/worksheets/sheet${i + 1}.xml`] = data;
  });
  Object.assign(parts, extra);
  const out: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(parts))
    out[k] = typeof v === "string" ? strToU8(v) : v;
  return out;
}

/** The .xlsx bytes of `xlsxFiles`. */
export function xlsxBytes(
  sheets: SheetSpec[],
  extra?: Record<string, string | Uint8Array>,
  opts?: Parameters<typeof xlsxFiles>[2],
): Uint8Array {
  return zipSync(xlsxFiles(sheets, extra, opts), { level: 0 });
}
