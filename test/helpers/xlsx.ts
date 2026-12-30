/** Builds .xlsx files part by part, the way other programs write them, so tests do not depend on the code under test. */
import type { Cell } from "@/tracker/parse";
import { XlsxPackage } from "@/backends/excel/ooxml/package";
import { ZipArchive } from "@/backends/excel/ooxml/zip";

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const OFFICE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";

export interface TabSpec {
  name: string;
  /** Cell values; a string starting with "=" is a formula, `=F2*2|84` with its saved result. */
  rows?: Cell[][];
  /** Style index by cell, such as `{ B2: 3 }`. */
  styles?: Record<string, number>;
  /** XML before and after `<sheetData>`. */
  before?: string;
  after?: string;
  /** Relationships of the tab: kind and target, plus "external". */
  rels?: { id: string; kind: string; target: string; external?: boolean }[];
}

export interface WorkbookSpec {
  tabs: TabSpec[];
  /** XML after `<sheets>` in the workbook part, for example defined names. */
  workbook?: string;
  workbookPr?: string;
  /** Extra `<fill>`, `<xf>` and `<dxf>` elements of the stylesheet. */
  fills?: string[];
  xfs?: string[];
  dxfs?: string[];
  numFmts?: string[];
  /** Other parts by name, with their content type when it is not a default one. */
  parts?: Record<string, { xml: string; type?: string }>;
  workbookRels?: { id: string; kind: string; target: string }[];
  workbookType?: string;
}

const esc = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export function letter(col: number): string {
  return col < 26
    ? String.fromCharCode(65 + col)
    : letter(Math.floor(col / 26) - 1) + letter(col % 26);
}

function cellXml(v: Cell, ref: string, style: number | undefined): string {
  const s = style === undefined ? "" : ` s="${style}"`;
  if (v === null || v === "")
    return style === undefined ? "" : `<c r="${ref}"${s}/>`;
  if (typeof v === "number") return `<c r="${ref}"${s}><v>${v}</v></c>`;
  if (typeof v === "boolean")
    return `<c r="${ref}"${s} t="b"><v>${v ? 1 : 0}</v></c>`;
  if (v.startsWith("=")) {
    const [formula = "", result = ""] = v.slice(1).split("|");
    const isNumber = result !== "" && !Number.isNaN(Number(result));
    return `<c r="${ref}"${s}${isNumber ? "" : ' t="str"'}><f>${esc(formula)}</f><v>${esc(result)}</v></c>`;
  }
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
}

function sheetXml(tab: TabSpec): string {
  const styles = tab.styles ?? {};
  const rows = (tab.rows ?? []).map((row, r) => {
    const last = Math.max(
      row.length,
      ...Object.keys(styles)
        .filter((k) => k.replace(/\D/g, "") === String(r + 1))
        .map((k) => k.replace(/\d/g, "").charCodeAt(0) - 64),
    );
    const cells = Array.from({ length: last }, (_, c) => {
      const ref = `${letter(c)}${r + 1}`;
      return cellXml(row[c] ?? "", ref, styles[ref]);
    }).join("");
    return cells === "" ? "" : `<row r="${r + 1}">${cells}</row>`;
  });
  return `<worksheet xmlns="${MAIN}" xmlns:r="${OFFICE}">${tab.before ?? ""}<sheetData>${rows.join("")}</sheetData>${tab.after ?? ""}</worksheet>`;
}

const relsXml = (
  rels: { id: string; kind: string; target: string; external?: boolean }[],
): string =>
  `<Relationships xmlns="${PKG}/relationships">${rels
    .map(
      (r) =>
        `<Relationship Id="${r.id}" Type="${OFFICE}/${r.kind}" Target="${esc(r.target)}"${r.external ? ' TargetMode="External"' : ""}/>`,
    )
    .join("")}</Relationships>`;

const block = (name: string, items: string[]): string =>
  items.length === 0
    ? ""
    : `<${name} count="${items.length}">${items.join("")}</${name}>`;

export async function makeXlsx(
  spec: WorkbookSpec,
): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Record<string, string> = {};
  const overrides: string[] = [];
  const override = (part: string, type: string): void => {
    overrides.push(`<Override PartName="/${part}" ContentType="${type}"/>`);
  };
  override("xl/workbook.xml", spec.workbookType ?? `${TYPE}.sheet.main+xml`);
  override("xl/styles.xml", `${TYPE}.styles+xml`);
  parts["_rels/.rels"] = relsXml([
    { id: "rId1", kind: "officeDocument", target: "xl/workbook.xml" },
  ]);
  parts["xl/workbook.xml"] =
    `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}">${spec.workbookPr ?? ""}<sheets>${spec.tabs
      .map(
        (t, i) =>
          `<sheet name="${esc(t.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
      )
      .join("")}</sheets>${spec.workbook ?? ""}</workbook>`;
  parts["xl/_rels/workbook.xml.rels"] = relsXml([
    ...spec.tabs.map((_, i) => ({
      id: `rId${i + 1}`,
      kind: "worksheet",
      target: `worksheets/sheet${i + 1}.xml`,
    })),
    { id: "rIdStyles", kind: "styles", target: "styles.xml" },
    ...(spec.workbookRels ?? []),
  ]);
  parts["xl/styles.xml"] =
    `<styleSheet xmlns="${MAIN}">${block("numFmts", spec.numFmts ?? [])}<fonts count="1"><font><sz val="11"/><name val="Arial"/></font></fonts>${block(
      "fills",
      [
        '<fill><patternFill patternType="none"/></fill>',
        '<fill><patternFill patternType="gray125"/></fill>',
        ...(spec.fills ?? []),
      ],
    )}<borders count="1"><border/></borders>${block("cellXfs", [
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>',
      ...(spec.xfs ?? []),
    ])}${block("dxfs", spec.dxfs ?? [])}</styleSheet>`;
  spec.tabs.forEach((tab, i) => {
    const part = `xl/worksheets/sheet${i + 1}.xml`;
    override(part, `${TYPE}.worksheet+xml`);
    parts[part] = sheetXml(tab);
    if (tab.rels !== undefined)
      parts[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = relsXml(tab.rels);
  });
  for (const [name, { xml, type }] of Object.entries(spec.parts ?? {})) {
    parts[name] = xml;
    if (type !== undefined) override(name, type);
  }
  parts["[Content_Types].xml"] =
    `<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>${overrides.join("")}</Types>`;
  const zip = new ZipArchive();
  for (const [name, xml] of Object.entries(parts))
    await zip.set(
      name,
      new TextEncoder().encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`,
      ),
    );
  return zip.toBytes();
}

/** The text of one part. */
export async function partText(
  bytes: Uint8Array,
  part: string,
): Promise<string> {
  return new TextDecoder().decode(await ZipArchive.read(bytes).get(part));
}

export const partNames = (bytes: Uint8Array): string[] =>
  ZipArchive.read(bytes).names();

export const openPackage = (bytes: Uint8Array): Promise<XlsxPackage> =>
  XlsxPackage.open(bytes);
