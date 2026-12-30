/** Builds `.xlsx` bytes from tables and raw XML, in the ways different programs write them. */
import { makeZip, type ZipInput } from "./zip";

export type BookValue =
  | string
  | number
  | boolean
  | null
  | {
      /** The value; for a formula the result last saved. */
      v?: string | number | boolean;
      /** Formula text, or the whole `<f>` element when it starts with `<`. */
      f?: string;
      /** Style index. */
      s?: number;
      /** The whole `<c>` element's content and type, for anything else. */
      raw?: { t?: string; inner: string };
    };

export interface SheetSpec {
  name: string;
  /** What the workbook calls the part, for a tab that is no worksheet. */
  kind?: "chartsheet";
  rows?: BookValue[][];
  /** Blocks before and after `sheetData`. */
  before?: string;
  after?: string;
  /** Attributes of a row by its number. */
  rowAttrs?: Record<number, string>;
  rels?: { id: string; kind: string; target: string; external?: boolean }[];
}

export interface BookSpec {
  sheets: SheetSpec[];
  /** Strings inside the cells instead of the shared table. */
  inline?: boolean;
  /** Elements carry the prefix `x:`. */
  prefix?: boolean;
  /** Relationship targets start at the package's root. */
  absolute?: boolean;
  /** Rows and cells without `r`. */
  noRefs?: boolean;
  /** `fills`, `cellXfs`, `dxfs`, `numFmts` as inner XML, added to the ones of `BASE`. */
  fills?: string[];
  numFmts?: string[];
  xfs?: string[];
  dxfs?: string[];
  /** Inner XML of `definedNames`. */
  names?: string;
  date1904?: boolean;
  parts?: {
    path: string;
    type?: string;
    data: string | Uint8Array;
    /** Relationship from the workbook. */
    kind?: string;
  }[];
  workbookPath?: string;
  workbookType?: string;
  /** Replaces the main namespace. */
  namespace?: string;
  /** Without the theme part. */
  noTheme?: boolean;
}

export const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const SHEET_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml";
export const esc = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;

/** Cell styles every book has: 0 General, 1 a date, 2 yellow fill, 3 thousands and decimals. */
const XFS = [
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`,
  `<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`,
  `<xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1"/>`,
  `<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`,
];
export const FIRST_OWN_STYLE = XFS.length;
export const FIRST_OWN_FILL = 3;

export function columnName(i: number): string {
  let out = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26))
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}

export const solidFill = (rgb: string): string =>
  `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;

function stylesXml(b: BookSpec): string {
  const fills = [
    `<fill><patternFill patternType="none"/></fill>`,
    `<fill><patternFill patternType="gray125"/></fill>`,
    solidFill("FFFF00"),
    ...(b.fills ?? []),
  ];
  const xfs = [...XFS, ...(b.xfs ?? [])];
  const dxfs = b.dxfs ?? [];
  const fmts = b.numFmts ?? [];
  return `${HEAD}<styleSheet xmlns="${NS}">${fmts.length ? `<numFmts count="${fmts.length}">${fmts.join("")}</numFmts>` : ""}<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="${fills.length}">${fills.join("")}</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="${dxfs.length}">${dxfs.join("")}</dxfs></styleSheet>`;
}

const THEME = `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme></a:themeElements></a:theme>`;

/** Strings of the shared table, in the order they are first used. */
class Strings {
  readonly list: string[] = [];
  private readonly at = new Map<string, number>();
  index(s: string): number {
    let i = this.at.get(s);
    if (i === undefined) {
      i = this.list.length;
      this.at.set(s, i);
      this.list.push(s);
    }
    return i;
  }
}

function cellXml(
  value: BookValue,
  r: string,
  b: BookSpec,
  strings: Strings,
): string {
  if (value === null) return "";
  const cell = typeof value === "object" ? value : { v: value };
  const attrs = `${r}${cell.s ? ` s="${cell.s}"` : ""}`;
  if (cell.raw)
    return `<c${attrs}${cell.raw.t ? ` t="${cell.raw.t}"` : ""}>${cell.raw.inner}</c>`;
  const f =
    cell.f === undefined
      ? ""
      : cell.f.startsWith("<")
        ? cell.f
        : `<f>${esc(cell.f)}</f>`;
  const v = cell.v;
  if (v === undefined || (v === "" && f === ""))
    return f === "" ? `<c${attrs}/>` : `<c${attrs}>${f}</c>`;
  if (typeof v === "number") return `<c${attrs}>${f}<v>${v}</v></c>`;
  if (typeof v === "boolean")
    return `<c${attrs} t="b">${f}<v>${v ? 1 : 0}</v></c>`;
  if (f !== "") return `<c${attrs} t="str">${f}<v>${esc(v)}</v></c>`;
  if (b.inline)
    return `<c${attrs} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  return `<c${attrs} t="s"><v>${strings.index(v)}</v></c>`;
}

function sheetXml(s: SheetSpec, b: BookSpec, strings: Strings): string {
  const rows = (s.rows ?? [])
    .map((row, i) => {
      const cells = row
        .map((v, c) =>
          cellXml(
            v,
            b.noRefs ? "" : ` r="${columnName(c)}${i + 1}"`,
            b,
            strings,
          ),
        )
        .join("");
      const attrs = s.rowAttrs?.[i + 1];
      if (cells === "" && attrs === undefined && !b.noRefs) return "";
      return `<row${b.noRefs ? "" : ` r="${i + 1}"`}${attrs ? ` ${attrs}` : ""}>${cells}</row>`;
    })
    .join("");
  return `${HEAD}<worksheet xmlns="${NS}" xmlns:r="${REL}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">${s.before ?? ""}<sheetData>${rows}</sheetData>${s.after ?? ""}</worksheet>`;
}

const prefixed = (xml: string): string =>
  xml
    .replace(/<(\/?)([a-zA-Z][\w]*)(?=[\s/>])/g, "<$1x:$2")
    .replace(` xmlns="${NS}"`, ` xmlns:x="${NS}"`);

const relsXml = (
  rels: { id: string; kind: string; target: string; external?: boolean }[],
): string =>
  `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels
    .map(
      (r) =>
        `<Relationship Id="${r.id}" Type="${REL}/${r.kind}" Target="${esc(r.target)}"${r.external ? ` TargetMode="External"` : ""}/>`,
    )
    .join("")}</Relationships>`;

export function makeBook(b: BookSpec): Uint8Array {
  const wb = b.workbookPath ?? "xl/workbook.xml";
  const dir = wb.slice(0, wb.lastIndexOf("/") + 1);
  const target = (path: string): string =>
    b.absolute ? `/${path}` : path.slice(dir.length);
  const strings = new Strings();
  const own = (xml: string): string => {
    const out = b.namespace ? xml.replaceAll(NS, b.namespace) : xml;
    return b.prefix ? prefixed(out) : out;
  };
  const types: string[] = [];
  const entries: ZipInput[] = [];
  const override = (path: string, type: string): void => {
    types.push(`<Override PartName="/${path}" ContentType="${type}"/>`);
  };
  const add = (path: string, type: string, data: string): void => {
    entries.push({ name: path, data });
    override(path, type);
  };
  const rels: { id: string; kind: string; target: string }[] = [];
  const sheetTags = b.sheets.map((s, i) => {
    const path = `${dir}worksheets/sheet${i + 1}.xml`;
    add(path, `${SHEET_TYPE}.worksheet+xml`, own(sheetXml(s, b, strings)));
    if (s.rels)
      entries.push({
        name: `${dir}worksheets/_rels/sheet${i + 1}.xml.rels`,
        data: relsXml(s.rels),
      });
    rels.push({
      id: `rId${i + 1}`,
      kind: s.kind ?? "worksheet",
      target: target(path),
    });
    return `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`;
  });
  add(`${dir}styles.xml`, `${SHEET_TYPE}.styles+xml`, own(stylesXml(b)));
  rels.push({ id: "rIdS", kind: "styles", target: target(`${dir}styles.xml`) });
  if (!b.noTheme) {
    add(
      `${dir}theme/theme1.xml`,
      "application/vnd.openxmlformats-officedocument.theme+xml",
      THEME,
    );
    rels.push({
      id: "rIdT",
      kind: "theme",
      target: target(`${dir}theme/theme1.xml`),
    });
  }
  if (strings.list.length > 0) {
    add(
      `${dir}sharedStrings.xml`,
      `${SHEET_TYPE}.sharedStrings+xml`,
      own(
        `${HEAD}<sst xmlns="${NS}" count="${strings.list.length}" uniqueCount="${strings.list.length}">${strings.list.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join("")}</sst>`,
      ),
    );
    rels.push({
      id: "rIdSS",
      kind: "sharedStrings",
      target: target(`${dir}sharedStrings.xml`),
    });
  }
  for (const [i, p] of (b.parts ?? []).entries()) {
    entries.push({ name: p.path, data: p.data });
    if (p.type) override(p.path, p.type);
    if (p.kind)
      rels.push({ id: `rIdX${i}`, kind: p.kind, target: target(p.path) });
  }
  const workbook = `${HEAD}<workbook xmlns="${NS}" xmlns:r="${REL}">${b.date1904 ? `<workbookPr date1904="1"/>` : `<workbookPr/>`}<sheets>${sheetTags.join("")}</sheets>${b.names ? `<definedNames>${b.names}</definedNames>` : ""}<calcPr calcId="191029"/></workbook>`;
  override(wb, b.workbookType ?? `${SHEET_TYPE}.sheet.main+xml`);
  return makeZip([
    {
      name: "[Content_Types].xml",
      data: `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/><Default Extension="png" ContentType="image/png"/>${types.join("")}</Types>`,
    },
    {
      name: "_rels/.rels",
      data: relsXml([
        {
          id: "rId1",
          kind: "officeDocument",
          target: b.absolute ? `/${wb}` : wb,
        },
      ]),
    },
    { name: wb, data: own(workbook) },
    {
      name: `${dir}_rels/${wb.slice(dir.length)}.rels`,
      data: relsXml(rels),
    },
    ...entries,
  ]);
}
