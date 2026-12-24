/**
 * Builds .xlsx files the way Excel stores them (shared strings, numbered
 * styles), from cell text and raw XML, so tests control every part of the file.
 */
import { isOurFormula } from "@/tracker/formulas";
import type { Cell } from "@/tracker/parse";
import { ruleFormulas } from "@/backends/excel/color-rules";
import { TrackerFile } from "@/backends/excel/tracker-file";
import { Zip } from "@/backends/excel/zip";

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006";
const SHEET_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.";

export const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

const letter = (i: number): string => String.fromCharCode(65 + i);

export interface SheetSpec {
  name: string;
  rows?: Cell[][];
  /** Raw `<c>` XML by address, in place of the cell from `rows`; `f:` text is a formula with its saved result. */
  cells?: Record<string, string>;
  /** `<row>` attributes by row number. */
  rowAttrs?: Record<number, string>;
  /** Style index by address. */
  styles?: Record<string, number>;
  /** XML before and after `<sheetData>`. */
  head?: string;
  tail?: string;
  /** Related parts: [relationship type, part name or external target]. */
  rels?: [type: string, target: string][];
}

export interface BookSpec {
  sheets: SheetSpec[];
  /** More parts by name, with their content type (null: by extension). */
  parts?: Record<string, { type: string | null; xml: string }>;
  /** Workbook relations beside sheets, styles and strings. */
  rels?: [type: string, target: string][];
  /** XML inside `<definedNames>`. */
  names?: string;
  workbookPr?: string;
  /** `<xf>` elements after the plain style 0. */
  xfs?: string;
  numFmts?: string;
  fills?: string;
  dxfs?: string;
}

function relsXml(list: { id: string; type: string; target: string }[]): string {
  return `<Relationships xmlns="${PKG}/relationships">${list
    .map(
      (r) =>
        `<Relationship Id="${r.id}" Type="${REL}/${r.type}" Target="${esc(r.target)}"${/^\w+:/.test(r.target) ? ' TargetMode="External"' : ""}/>`,
    )
    .join("")}</Relationships>`;
}

export async function buildXlsx(spec: BookSpec): Promise<Uint8Array> {
  const strings: string[] = [];
  const shared = (s: string): number => {
    const i = strings.indexOf(s);
    return i >= 0 ? i : strings.push(s) - 1;
  };
  const sheetXml = (s: SheetSpec): string => {
    const at = new Map<number, Map<number, string>>();
    const put = (row: number, col: number, xml: string): void => {
      const line = at.get(row) ?? new Map<number, string>();
      line.set(col, xml);
      at.set(row, line);
    };
    (s.rows ?? []).forEach((row, r) =>
      row.forEach((v, c) => {
        const ref = letter(c) + (r + 1);
        const style = s.styles?.[ref] ? ` s="${s.styles[ref]}"` : "";
        if (v === "" || v === null) {
          if (style) put(r + 1, c, `<c r="${ref}"${style}/>`);
        } else if (typeof v === "string")
          put(r + 1, c, `<c r="${ref}"${style} t="s"><v>${shared(v)}</v></c>`);
        else if (typeof v === "boolean")
          put(r + 1, c, `<c r="${ref}"${style} t="b"><v>${v ? 1 : 0}</v></c>`);
        else put(r + 1, c, `<c r="${ref}"${style}><v>${v}</v></c>`);
      }),
    );
    for (const [ref, xml] of Object.entries(s.cells ?? {}))
      put(Number(ref.slice(1)), ref.charCodeAt(0) - 65, xml);
    const rows = [...at]
      .sort((a, b) => a[0] - b[0])
      .map(
        ([r, line]) =>
          `<row r="${r}"${s.rowAttrs?.[r] ? " " + s.rowAttrs[r] : ""}>${[
            ...line,
          ]
            .sort((a, b) => a[0] - b[0])
            .map(([, xml]) => xml)
            .join("")}</row>`,
      );
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<worksheet xmlns="${MAIN}" xmlns:r="${REL}">${s.head ?? ""}<sheetData>${rows.join("")}</sheetData>${s.tail ?? ""}</worksheet>`;
  };
  const zip = new Zip();
  const add = (name: string, xml: string): Promise<void> =>
    zip.set(name, new TextEncoder().encode(xml));
  const sheets = spec.sheets.map(sheetXml);
  const overrides: [string, string][] = [
    ["xl/workbook.xml", SHEET_TYPE + "sheet.main+xml"],
    ["xl/styles.xml", SHEET_TYPE + "styles+xml"],
    ["xl/sharedStrings.xml", SHEET_TYPE + "sharedStrings+xml"],
    ...sheets.map((_, i): [string, string] => [
      `xl/worksheets/sheet${i + 1}.xml`,
      SHEET_TYPE + "worksheet+xml",
    ]),
    ...Object.entries(spec.parts ?? {}).flatMap(
      ([name, p]): [string, string][] => (p.type ? [[name, p.type]] : []),
    ),
  ];
  await add(
    "[Content_Types].xml",
    `<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>${overrides
      .map(([n, t]) => `<Override PartName="/${n}" ContentType="${t}"/>`)
      .join("")}</Types>`,
  );
  await add(
    "_rels/.rels",
    relsXml([
      { id: "rId1", type: "officeDocument", target: "xl/workbook.xml" },
    ]),
  );
  await add(
    "xl/workbook.xml",
    `<workbook xmlns="${MAIN}" xmlns:r="${REL}">${spec.workbookPr ?? ""}<sheets>${spec.sheets
      .map(
        (s, i) =>
          `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
      )
      .join(
        "",
      )}</sheets>${spec.names ? `<definedNames>${spec.names}</definedNames>` : ""}<calcPr calcId="191029"/></workbook>`,
  );
  await add(
    "xl/_rels/workbook.xml.rels",
    relsXml([
      ...sheets.map((_, i) => ({
        id: `rId${i + 1}`,
        type: "worksheet",
        target: `worksheets/sheet${i + 1}.xml`,
      })),
      { id: "rId100", type: "styles", target: "styles.xml" },
      { id: "rId101", type: "sharedStrings", target: "sharedStrings.xml" },
      ...(spec.rels ?? []).map(([type, target], i) => ({
        id: `rId${200 + i}`,
        type,
        target,
      })),
    ]),
  );
  for (const [i, xml] of sheets.entries())
    await add(`xl/worksheets/sheet${i + 1}.xml`, xml);
  for (const [i, s] of spec.sheets.entries())
    if (s.rels)
      await add(
        `xl/worksheets/_rels/sheet${i + 1}.xml.rels`,
        relsXml(
          s.rels.map(([type, target], n) => ({
            id: `rId${n + 1}`,
            type,
            target,
          })),
        ),
      );
  await add(
    "xl/styles.xml",
    `<styleSheet xmlns="${MAIN}">${spec.numFmts ? `<numFmts count="1">${spec.numFmts}</numFmts>` : ""}<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${spec.fills ?? ""}</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>${spec.xfs ?? ""}</cellXfs>${spec.dxfs ? `<dxfs count="1">${spec.dxfs}</dxfs>` : ""}</styleSheet>`,
  );
  await add(
    "xl/sharedStrings.xml",
    `<sst xmlns="${MAIN}">${strings.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join("")}</sst>`,
  );
  for (const [name, p] of Object.entries(spec.parts ?? {}))
    await add(name, p.xml);
  return zip.toBytes();
}

/** A fill of one colour, for `BookSpec.fills`. */
export const fillXml = (hex: string): string =>
  `<fill><patternFill patternType="solid"><fgColor rgb="FF${hex.replace("#", "")}"/><bgColor indexed="64"/></patternFill></fill>`;

/** Reads a file back through the code under test: its tables, rules and parts. */
export async function readXlsx(bytes: Uint8Array): Promise<{
  file: TrackerFile;
  tables: TrackerFile["doc"]["tables"];
  rules: { ours: number; user: string[] };
  part: (name: string) => Promise<string>;
}> {
  const zip = Zip.read(bytes);
  const file = await TrackerFile.read(bytes);
  const formulas = ruleFormulas(file.main);
  return {
    file,
    tables: file.doc.tables,
    rules: {
      ours: formulas.filter(isOurFormula).length,
      user: formulas.filter((f) => !isOurFormula(f)),
    },
    part: async (name) => new TextDecoder().decode(await zip.bytes(name)),
  };
}
