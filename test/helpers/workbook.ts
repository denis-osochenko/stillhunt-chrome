// Builds and checks .xlsx files with fflate, so the engine is never checked by itself (excel LLD §9).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix, relative } from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

export type Parts = Record<string, string | Uint8Array>;

export function buildXlsx(parts: Parts): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  for (const [name, value] of Object.entries(parts))
    files[name] = typeof value === "string" ? strToU8(value) : value;
  return zipSync(files, { mtime: "2026-01-01T00:00:00Z" });
}

export function readParts(bytes: Uint8Array): Record<string, string> {
  return Object.fromEntries(
    Object.entries(unzipSync(bytes)).map(([n, v]) => [n, strFromU8(v)]),
  );
}

/** The parts of `test/fixtures/excel/<name>/`, one file per part. */
export function fixtureParts(name: string): Record<string, string> {
  const root = join(import.meta.dirname, "../fixtures/excel", name);
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir).sort()) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else
        out[relative(root, path).split("\\").join("/")] = readFileSync(
          path,
          "utf8",
        );
    }
  };
  walk(root);
  return out;
}

export const fixtureXlsx = (name: string): Uint8Array =>
  buildXlsx(fixtureParts(name));

// ---- small workbooks written in the tests ----

const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_NS = "http://schemas.openxmlformats.org/package/2006";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";
export const XLSX_REL = REL_NS;

export const escapeXml = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export const letter = (col: number): string =>
  col < 26
    ? String.fromCharCode(65 + col)
    : letter(Math.floor(col / 26) - 1) + letter(col % 26);

/** A cell value: text, number, boolean, nothing, or raw `<c>` attributes and body. */
export type TestCell =
  | string
  | number
  | boolean
  | null
  | { f?: string; v?: string | number; t?: string; s?: number };

export function cellXml(ref: string, cell: TestCell): string {
  if (cell === null) return "";
  if (typeof cell === "string")
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`;
  if (typeof cell === "number") return `<c r="${ref}"><v>${cell}</v></c>`;
  if (typeof cell === "boolean")
    return `<c r="${ref}" t="b"><v>${Number(cell)}</v></c>`;
  const attrs = `${cell.s === undefined ? "" : ` s="${cell.s}"`}${cell.t ? ` t="${cell.t}"` : ""}`;
  const f = cell.f === undefined ? "" : `<f>${escapeXml(cell.f)}</f>`;
  const v = cell.v === undefined ? "" : `<v>${escapeXml(String(cell.v))}</v>`;
  return `<c r="${ref}"${attrs}>${f}${v}</c>`;
}

export const rowsXml = (rows: TestCell[][]): string =>
  rows
    .map(
      (cells, r) =>
        `<row r="${r + 1}">${cells.map((c, i) => cellXml(`${letter(i)}${r + 1}`, c)).join("")}</row>`,
    )
    .join("");

/** A worksheet; `after` is the XML that follows `sheetData`, `before` what precedes it. */
export const sheetXml = (
  rows: TestCell[][] | string,
  after = "",
  before = "",
): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">${before}<sheetData>${typeof rows === "string" ? rows : rowsXml(rows)}</sheetData>${after}</worksheet>`;

export const relsXml = (
  rels: [id: string, type: string, target: string, mode?: string][],
): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${PKG_NS}/relationships">${rels
    .map(
      ([id, type, target, mode]) =>
        `<Relationship Id="${id}" Type="${type.includes("://") ? type : `${REL_NS}/${type}`}" Target="${escapeXml(target)}"${mode ? ` TargetMode="${mode}"` : ""}/>`,
    )
    .join("")}</Relationships>`;

const DEFAULT_STYLES = `<styleSheet xmlns="${MAIN_NS}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>`;

export interface WorkbookSpec {
  /** Tab name to worksheet XML, in tab order. */
  sheets: Record<string, string>;
  /** Inner XML of `definedNames`. */
  names?: string;
  styles?: string;
  /** Added or replaced parts. */
  extra?: Parts;
  /** Content type overrides for `extra` parts. */
  types?: Record<string, string>;
  workbookPr?: string;
  /** Further relationships of the workbook part. */
  rels?: [id: string, type: string, target: string][];
}

export function workbookParts(spec: WorkbookSpec): Parts {
  const names = Object.keys(spec.sheets);
  const overrides: Record<string, string> = {
    "xl/workbook.xml": `${TYPE}.sheet.main+xml`,
    "xl/styles.xml": `${TYPE}.styles+xml`,
    ...Object.fromEntries(
      names.map((_, i) => [
        `xl/worksheets/sheet${i + 1}.xml`,
        `${TYPE}.worksheet+xml`,
      ]),
    ),
    ...spec.types,
  };
  return {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="${PKG_NS}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>${Object.entries(
      overrides,
    )
      .map(([p, t]) => `<Override PartName="/${p}" ContentType="${t}"/>`)
      .join("")}</Types>`,
    "_rels/.rels": relsXml([["rId1", "officeDocument", "xl/workbook.xml"]]),
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">${spec.workbookPr ?? ""}<sheets>${names
      .map(
        (n, i) =>
          `<sheet name="${escapeXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
      )
      .join(
        "",
      )}</sheets>${spec.names ? `<definedNames>${spec.names}</definedNames>` : ""}</workbook>`,
    "xl/_rels/workbook.xml.rels": relsXml([
      ...names.map((_, i): [string, string, string] => [
        `rId${i + 1}`,
        "worksheet",
        `worksheets/sheet${i + 1}.xml`,
      ]),
      [`rId${names.length + 1}`, "styles", "styles.xml"],
      ...(spec.rels ?? []),
    ]),
    "xl/styles.xml": spec.styles ?? DEFAULT_STYLES,
    ...Object.fromEntries(
      names.map((n, i) => [
        `xl/worksheets/sheet${i + 1}.xml`,
        spec.sheets[n] as string,
      ]),
    ),
    ...spec.extra,
  };
}

export const miniXlsx = (spec: WorkbookSpec): Uint8Array =>
  buildXlsx(workbookParts(spec));

// ---- an XML reader of the tests' own ----

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const unescapeXml = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e.startsWith("#x"))
      return String.fromCodePoint(parseInt(e.slice(2), 16));
    if (e.startsWith("#")) return String.fromCodePoint(Number(e.slice(1)));
    return (
      { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[e as "amp"] ?? all
    );
  });

/** The document element; throws when tags do not balance. */
export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: "#root", attrs: {}, children: [], text: "" };
  const stack = [root];
  const token =
    /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)|(<)/g;
  for (const m of xml.matchAll(token)) {
    const top = stack[stack.length - 1] as XmlNode;
    if (m[7] !== undefined) throw new Error("stray <");
    if (m[6] !== undefined) top.text += unescapeXml(m[6]);
    else if (m[1] !== undefined) top.text += m[1];
    else if (m[2] !== undefined) {
      if (top.name !== m[2]) throw new Error(`</${m[2]}> closes <${top.name}>`);
      stack.pop();
    } else if (m[3] !== undefined) {
      const attrs: Record<string, string> = {};
      for (const a of (m[4] ?? "").matchAll(
        /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
      )) {
        const key = a[1] as string;
        if (key in attrs) throw new Error(`repeated attribute ${key}`);
        attrs[key] = unescapeXml(a[2] ?? a[3] ?? "");
      }
      const node = { name: m[3], attrs, children: [], text: "" };
      top.children.push(node);
      if (m[5] !== "/") stack.push(node);
    }
  }
  if (stack.length !== 1 || root.children.length !== 1)
    throw new Error("unbalanced");
  return root.children[0] as XmlNode;
}

const local = (name: string): string => name.slice(name.indexOf(":") + 1);
export const childrenOf = (n: XmlNode, name: string): XmlNode[] =>
  n.children.filter((c) => local(c.name) === name);
export const childOf = (n: XmlNode, name: string): XmlNode | undefined =>
  childrenOf(n, name)[0];

/** Every descendant (and the node) with this local name. */
export function findAll(n: XmlNode, name: string): XmlNode[] {
  const own = local(n.name) === name ? [n] : [];
  return [...own, ...n.children.flatMap((c) => findAll(c, name))];
}

// ---- what Excel would call a damaged package ----

const ORDER: Record<string, string> = {
  worksheet:
    "sheetPr dimension sheetViews sheetFormatPr cols sheetData sheetCalcPr sheetProtection protectedRanges scenarios autoFilter sortState dataConsolidate customSheetViews mergeCells phoneticPr conditionalFormatting dataValidations hyperlinks printOptions pageMargins pageSetup headerFooter rowBreaks colBreaks customProperties cellWatches ignoredErrors smartTags drawing legacyDrawing legacyDrawingHF drawingHF picture oleObjects controls webPublishItems tableParts extLst",
  workbook:
    "fileVersion fileSharing workbookPr workbookProtection bookViews sheets functionGroups externalReferences definedNames calcPr oleSize customWorkbookViews pivotCaches smartTagPr smartTagTypes webPublishing fileRecoveryPr webPublishObjects extLst",
  styleSheet:
    "numFmts fonts fills borders cellStyleXfs cellXfs cellStyles dxfs tableStyles colors extLst",
};

const columnIndex = (ref: string): number =>
  [...(/^[A-Z]+/.exec(ref)?.[0] ?? "")].reduce(
    (n, c) => n * 26 + c.charCodeAt(0) - 64,
    0,
  );

function duplicates(values: string[]): string[] {
  return values.filter((v, i) => values.indexOf(v) !== i);
}

export function packageProblems(bytes: Uint8Array): string[] {
  const parts = readParts(bytes);
  const out: string[] = [];
  const docs = new Map<string, XmlNode>();
  for (const [name, text] of Object.entries(parts)) {
    if (!/\.(xml|rels)$/.test(name)) continue;
    try {
      docs.set(name, parseXml(text));
    } catch (e) {
      out.push(`${name}: ${(e as Error).message}`);
    }
  }
  const types = docs.get("[Content_Types].xml");
  if (!types) return [...out, "no [Content_Types].xml"];
  const defaults = new Set(
    childrenOf(types, "Default").map((d) => d.attrs.Extension?.toLowerCase()),
  );
  const overrides = childrenOf(types, "Override").map((o) =>
    (o.attrs.PartName ?? "").slice(1),
  );
  for (const d of duplicates(overrides)) out.push(`two overrides for ${d}`);
  for (const p of overrides) if (!(p in parts)) out.push(`override of ${p}`);
  for (const name of Object.keys(parts)) {
    const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
    if (!overrides.includes(name) && !defaults.has(ext))
      out.push(`${name} has no content type`);
  }
  if (!("_rels/.rels" in parts)) out.push("no _rels/.rels");

  for (const [name, doc] of docs) {
    if (name.endsWith(".rels")) {
      const base = posix.dirname(posix.dirname(name));
      const rels = childrenOf(doc, "Relationship");
      for (const d of duplicates(rels.map((r) => r.attrs.Id ?? "")))
        out.push(`${name}: two ${d}`);
      for (const r of rels) {
        if (r.attrs.TargetMode === "External") continue;
        const target = r.attrs.Target ?? "";
        const path = target.startsWith("/")
          ? target.slice(1)
          : posix.join(base, target);
        if (!(path in parts)) out.push(`${name}: missing ${path}`);
      }
      continue;
    }
    const root = local(doc.name);
    const order = ORDER[root]?.split(" ");
    if (order) {
      let at = 0;
      for (const c of doc.children) {
        const i = order.indexOf(local(c.name));
        if (i < 0) continue;
        if (i < at) out.push(`${name}: ${c.name} out of order`);
        at = Math.max(at, i);
      }
    }
    if (root === "workbook") {
      const sheets = findAll(doc, "sheet");
      for (const key of ["name", "sheetId", "r:id"])
        for (const d of duplicates(
          sheets.map((s) => (s.attrs[key] ?? "").toLowerCase()),
        ))
          out.push(`${name}: two sheets with ${key} ${d}`);
      const rels = docs.get(
        `${posix.dirname(name)}/_rels/${posix.basename(name)}.rels`,
      );
      const ids = new Set(rels?.children.map((r) => r.attrs.Id));
      for (const s of sheets)
        if (!ids.has(s.attrs["r:id"]))
          out.push(`${name}: sheet ${s.attrs.name} has no relationship`);
      for (const d of duplicates(
        findAll(doc, "definedName").map(
          (n) =>
            `${(n.attrs.name ?? "").toLowerCase()} ${n.attrs.localSheetId}`,
        ),
      ))
        out.push(`${name}: two names ${d}`);
    }
  }

  const styles = docs.get("xl/styles.xml");
  const count = (list: string, item: string): number => {
    const node = styles && childOf(styles, list);
    const items = node ? childrenOf(node, item) : [];
    if (node?.attrs.count && Number(node.attrs.count) !== items.length)
      out.push(`xl/styles.xml: wrong ${list} count`);
    return items.length;
  };
  const xfs = count("cellXfs", "xf");
  const dxfs = count("dxfs", "dxf");
  count("fills", "fill");
  count("fonts", "font");
  count("borders", "border");
  count("numFmts", "numFmt");
  const strings = docs.get("xl/sharedStrings.xml");
  const shared = strings ? childrenOf(strings, "si").length : 0;

  for (const [name, doc] of docs) {
    if (local(doc.name) !== "worksheet") continue;
    let row = 0;
    for (const r of findAll(doc, "row")) {
      const at = r.attrs.r ? Number(r.attrs.r) : row + 1;
      if (at <= row) out.push(`${name}: row ${at} out of order`);
      row = at;
      let col = 0;
      for (const c of childrenOf(r, "c")) {
        const ref = c.attrs.r;
        const i = ref ? columnIndex(ref) : col + 1;
        if (i <= col) out.push(`${name}: cell ${ref} out of order`);
        if (ref && Number(ref.replace(/^[A-Z]+/, "")) !== at)
          out.push(`${name}: cell ${ref} in row ${at}`);
        col = i;
        if (c.attrs.s && Number(c.attrs.s) >= xfs)
          out.push(`${name}: style ${c.attrs.s} of ${ref} is missing`);
        if (c.attrs.t === "s" && Number(childOf(c, "v")?.text) >= shared)
          out.push(`${name}: string of ${ref} is missing`);
      }
    }
    for (const rule of findAll(doc, "cfRule"))
      if (rule.attrs.dxfId && Number(rule.attrs.dxfId) >= dxfs)
        out.push(`${name}: dxf ${rule.attrs.dxfId} is missing`);
    for (const list of ["mergeCells", "dataValidations", "hyperlinks"]) {
      const node = childOf(doc, list);
      if (!node) continue;
      if (node.children.length === 0) out.push(`${name}: empty ${list}`);
      if (node.attrs.count && Number(node.attrs.count) !== node.children.length)
        out.push(`${name}: wrong ${list} count`);
    }
    for (const d of duplicates(
      findAll(doc, "hyperlink").map((h) => h.attrs.ref ?? ""),
    ))
      out.push(`${name}: two links at ${d}`);
  }
  for (const [name, doc] of docs)
    if (local(doc.name) === "comments")
      for (const d of duplicates(
        findAll(doc, "comment").map((c) => c.attrs.ref ?? ""),
      ))
        out.push(`${name}: two comments at ${d}`);
  return out;
}
