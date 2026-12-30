/**
 * An independent judge of `.xlsx` files (excel LLD §13.1): its own ZIP and XML reading, so a
 * mistake in the extension's reader cannot hide one in its writer. Returns what is wrong.
 */
import { crc32, inflateRawSync } from "node:zlib";

interface Node {
  name: string;
  attrs: Record<string, string>;
  kids: Node[];
  text: string;
}

const BLOCKS =
  "sheetPr dimension sheetViews sheetFormatPr cols sheetData sheetCalcPr sheetProtection protectedRanges scenarios autoFilter sortState dataConsolidate customSheetViews mergeCells phoneticPr conditionalFormatting dataValidations hyperlinks printOptions pageMargins pageSetup headerFooter rowBreaks colBreaks customProperties cellWatches ignoredErrors smartTags drawing legacyDrawing legacyDrawingHF picture oleObjects controls webPublishItems tableParts extLst".split(
    " ",
  );
const STYLE_BLOCKS =
  "numFmts fonts fills borders cellStyleXfs cellXfs cellStyles dxfs tableStyles colors extLst".split(
    " ",
  );
const WORKBOOK_BLOCKS =
  "fileVersion fileSharing workbookPr workbookProtection bookViews sheets functionGroups externalReferences definedNames calcPr oleSize customWorkbookViews pivotCaches smartTagPr smartTagTypes webPublishing fileRecoveryPr webPublishObjects extLst".split(
    " ",
  );

/** Entries by name, in file order. Throws on a broken file. */
export function unzip(bytes: Uint8Array): Map<string, Buffer> {
  const b = Buffer.from(bytes);
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) throw new Error("zip: no end record");
  const count = b.readUInt16LE(end + 10);
  let p = b.readUInt32LE(end + 16);
  if (p + b.readUInt32LE(end + 12) !== end)
    throw new Error("zip: directory size");
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    if (b.readUInt32LE(p) !== 0x02014b50) throw new Error("zip: directory");
    const nameLength = b.readUInt16LE(p + 28);
    const name = b.toString("utf8", p + 46, p + 46 + nameLength);
    const method = b.readUInt16LE(p + 10);
    const packed = b.readUInt32LE(p + 20);
    const at = b.readUInt32LE(p + 42);
    if (b.readUInt32LE(at) !== 0x04034b50)
      throw new Error(`zip: local header of ${name}`);
    const localName = b.toString(
      "utf8",
      at + 30,
      at + 30 + b.readUInt16LE(at + 26),
    );
    if (localName !== name) throw new Error(`zip: names of ${name}`);
    const data = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28);
    const raw = b.subarray(data, data + packed);
    // The checksum and the sizes stand twice: in the directory, and beside or behind the data.
    const later = (b.readUInt16LE(p + 8) & 8) !== 0;
    const own = later ? data + packed + 4 : at + 14;
    if (later && b.readUInt32LE(own - 4) !== 0x08074b50)
      throw new Error(`zip: descriptor of ${name}`);
    if (!b.subarray(own, own + 12).equals(b.subarray(p + 16, p + 28)))
      throw new Error(`zip: two different sizes of ${name}`);
    const content = method === 0 ? raw : inflateRawSync(raw);
    if (crc32(content) !== b.readUInt32LE(p + 16))
      throw new Error(`zip: checksum of ${name}`);
    if (content.length !== b.readUInt32LE(p + 24))
      throw new Error(`zip: size of ${name}`);
    if (out.has(name)) throw new Error(`zip: ${name} twice`);
    out.set(name, content);
    p += 46 + nameLength + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return out;
}

const decode = (s: string): string =>
  s.replace(/&([^;]*);/g, (_, e: string) => {
    const known: Record<string, string> = {
      amp: "&",
      lt: "<",
      gt: ">",
      quot: '"',
      apos: "'",
    };
    if (known[e] !== undefined) return known[e];
    if (/^#x[\da-f]+$/i.test(e))
      return String.fromCodePoint(parseInt(e.slice(2), 16));
    if (/^#\d+$/.test(e)) return String.fromCodePoint(Number(e.slice(1)));
    throw new Error(`xml: entity &${e};`);
  });

/** A strict reader: names without their prefixes, attributes as written. */
export function parseStrict(input: string): Node {
  const text = input.replace(/^\uFEFF/, "").replace(/^<\?xml[^>]*\?>/, "");
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/.test(text))
    throw new Error("xml: a character XML cannot hold");
  const token =
    /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/y;
  const top: Node = { name: "", attrs: {}, kids: [], text: "" };
  const stack: { node: Node; qname: string; ns: Set<string> }[] = [
    { node: top, qname: "", ns: new Set(["xml"]) },
  ];
  while (token.lastIndex < text.length) {
    const at = token.lastIndex;
    const m = token.exec(text);
    if (m === null)
      throw new Error(`xml: not well-formed at ${text.slice(at, at + 60)}`);
    const open = stack[stack.length - 1] as (typeof stack)[number];
    if (m[2] !== undefined) {
      if (open.qname !== m[2] || stack.length === 1)
        throw new Error(`xml: </${m[2]}> closes <${open.qname}>`);
      stack.pop();
    } else if (m[3] !== undefined) {
      const attrs: Record<string, string> = {};
      const ns = new Set(open.ns);
      for (const a of (m[4] ?? "").matchAll(
        /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
      )) {
        const name = a[1] as string;
        if (name in attrs) throw new Error(`xml: ${name} twice on <${m[3]}>`);
        attrs[name] = decode(a[2] ?? a[3] ?? "");
        if (name.startsWith("xmlns:")) ns.add(name.slice(6));
      }
      for (const q of [m[3], ...Object.keys(attrs)])
        if (
          q.includes(":") &&
          !q.startsWith("xmlns:") &&
          !ns.has(q.split(":")[0] as string)
        )
          throw new Error(`xml: prefix of ${q} is not declared`);
      const node: Node = {
        name: m[3].replace(/^.*:/, ""),
        attrs,
        kids: [],
        text: "",
      };
      open.node.kids.push(node);
      if (m[5] !== "/") stack.push({ node, qname: m[3], ns });
    } else if (m[1] !== undefined) open.node.text += m[1];
    else if (m[6] !== undefined) {
      if (stack.length === 1 && m[6].trim() !== "")
        throw new Error("xml: text outside the root");
      open.node.text += decode(m[6]);
    }
  }
  if (stack.length !== 1) throw new Error("xml: an element without an end");
  if (top.kids.length !== 1) throw new Error("xml: not one root");
  return top.kids[0] as Node;
}

const kid = (n: Node | undefined, name: string): Node | undefined =>
  n?.kids.find((k) => k.name === name);
const kidsOf = (n: Node | undefined, name: string): Node[] =>
  n?.kids.filter((k) => k.name === name) ?? [];
const walk = (n: Node, name: string): Node[] => [
  ...(n.name === name ? [n] : []),
  ...n.kids.flatMap((k) => walk(k, name)),
];

interface Area {
  c1: number;
  r1: number;
  c2: number;
  r2: number;
}
const colOf = (s: string): number =>
  [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
function area(ref: string): Area {
  const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(ref);
  if (m === null) throw new Error(`area ${ref}`);
  const [c1, r1] = [colOf(m[1] as string), Number(m[2])];
  return {
    c1,
    r1,
    c2: m[3] === undefined ? c1 : colOf(m[3]),
    r2: m[4] === undefined ? r1 : Number(m[4]),
  };
}
const overlap = (a: Area, b: Area): boolean =>
  a.c1 <= b.c2 && b.c1 <= a.c2 && a.r1 <= b.r2 && b.r1 <= a.r2;

function checkOrder(kids: Node[], order: string[], where: string): string[] {
  let last = -1;
  const out: string[] = [];
  for (const k of kids) {
    const at = order.indexOf(k.name);
    if (at < 0) {
      if (k.name !== "AlternateContent")
        out.push(`${where}: unknown block ${k.name}`);
      continue;
    }
    if (at < last) out.push(`${where}: ${k.name} is out of order`);
    last = Math.max(last, at);
  }
  return out;
}

function checkFormula(f: string, where: string): string[] {
  const out: string[] = [];
  if (f.length > 8192)
    out.push(`${where}: a formula of ${f.length} characters`);
  if (!f.includes('"')) return out;
  for (const m of f.matchAll(/"((?:[^"]|"")*)"/g))
    if ((m[1] ?? "").length > 255)
      out.push(`${where}: a text of ${(m[1] ?? "").length} characters`);
  return out;
}

const twice = (values: string[]): string[] =>
  values.filter((v, i) => values.indexOf(v) !== i);

interface Styles {
  xfs: number;
  dxfs: number;
  strings: number;
}

function checkSheet(root: Node, where: string, st: Styles): string[] {
  const out = checkOrder(root.kids, BLOCKS, where);
  if (kidsOf(root, "sheetData").length !== 1) out.push(`${where}: sheetData`);
  const styleOk = (n: Node, name: string): void => {
    const s = n.attrs[name];
    if (s !== undefined && !(Number(s) < st.xfs))
      out.push(`${where}: style ${s} of ${n.attrs.r ?? n.name}`);
  };
  const shared = walk(root, "f").filter((f) => f.attrs.t === "shared");
  const masters = new Set(shared.filter((f) => f.text).map((f) => f.attrs.si));
  for (const { attrs } of shared)
    if (!masters.has(attrs.si))
      out.push(`${where}: shared formula ${attrs.si} without its text`);
  let lastRow = 0;
  for (const row of kidsOf(kid(root, "sheetData"), "row")) {
    const r = row.attrs.r === undefined ? lastRow + 1 : Number(row.attrs.r);
    if (!(r > lastRow)) out.push(`${where}: row ${r} after ${lastRow}`);
    lastRow = r;
    styleOk(row, "s");
    let lastCol = 0;
    for (const c of kidsOf(row, "c")) {
      const at =
        c.attrs.r === undefined ? { c1: lastCol + 1, r1: r } : area(c.attrs.r);
      if (at.r1 !== r) out.push(`${where}: cell ${c.attrs.r} in row ${r}`);
      if (at.c1 <= lastCol) out.push(`${where}: cell ${c.attrs.r} order`);
      lastCol = at.c1;
      styleOk(c, "s");
      if (c.attrs.t === "s" && !(Number(kid(c, "v")?.text ?? NaN) < st.strings))
        out.push(`${where}: shared string of ${c.attrs.r}`);
      for (const f of kidsOf(c, "f"))
        out.push(...checkFormula(f.text, `${where} ${c.attrs.r}`));
    }
  }
  for (const col of walk(root, "col")) styleOk(col, "style");
  const rules = kidsOf(root, "conditionalFormatting").flatMap((cf) =>
    kidsOf(cf, "cfRule"),
  );
  for (const p of twice(rules.map((r) => r.attrs.priority ?? "")))
    out.push(`${where}: priority ${p} twice`);
  for (const r of rules) {
    if (r.attrs.dxfId !== undefined && !(Number(r.attrs.dxfId) < st.dxfs))
      out.push(`${where}: dxf ${r.attrs.dxfId}`);
    for (const f of kidsOf(r, "formula"))
      out.push(...checkFormula(f.text, `${where} rule`));
  }
  const checks = kid(root, "dataValidations");
  const validations = kidsOf(checks, "dataValidation");
  if (
    checks &&
    Number(checks.attrs.count ?? validations.length) !== validations.length
  )
    out.push(`${where}: count of validations`);
  if (checks && validations.length === 0)
    out.push(`${where}: empty dataValidations`);
  const areas = validations.map((v) =>
    (v.attrs.sqref ?? "").split(/\s+/).map(area),
  );
  areas.forEach((a, i) => {
    if (
      areas
        .slice(i + 1)
        .some((b) => a.some((x) => b.some((y) => overlap(x, y))))
    )
      out.push(`${where}: overlapping validations`);
  });
  const merges = kidsOf(kid(root, "mergeCells"), "mergeCell").map((m) =>
    area(m.attrs.ref ?? ""),
  );
  merges.forEach((a, i) => {
    if (merges.slice(i + 1).some((b) => overlap(a, b)))
      out.push(`${where}: overlapping merges`);
  });
  for (const name of ["hyperlinks", "mergeCells", "conditionalFormatting"])
    for (const k of kidsOf(root, name))
      if (k.kids.length === 0) out.push(`${where}: empty ${name}`);
  return out;
}

const dirOf = (path: string): string[] => path.split("/").slice(0, -1);
function resolve(from: string, target: string): string {
  const base = target.startsWith("/") ? [] : dirOf(from);
  for (const s of target.split("/")) {
    if (s === "..") base.pop();
    else if (s !== "" && s !== ".") base.push(s);
  }
  return base.join("/");
}

function checkStyles(root: Node): {
  problems: string[];
  st: Omit<Styles, "strings">;
} {
  const problems = checkOrder(root.kids, STYLE_BLOCKS, "styles");
  const n = (block: string, item: string): number =>
    kidsOf(kid(root, block), item).length;
  const counts = {
    fontId: n("fonts", "font"),
    fillId: n("fills", "fill"),
    borderId: n("borders", "border"),
  };
  for (const xf of kidsOf(kid(root, "cellXfs"), "xf"))
    for (const [k, max] of Object.entries(counts))
      if (!(Number(xf.attrs[k] ?? 0) < max))
        problems.push(`styles: ${k} ${xf.attrs[k]}`);
  for (const b of root.kids)
    if (b.attrs.count !== undefined && Number(b.attrs.count) !== b.kids.length)
      problems.push(`styles: count of ${b.name}`);
  const custom = kidsOf(kid(root, "numFmts"), "numFmt").map(
    (f) => f.attrs.numFmtId ?? "",
  );
  for (const id of twice(custom)) problems.push(`styles: numFmt ${id} twice`);
  return { problems, st: { xfs: n("cellXfs", "xf"), dxfs: n("dxfs", "dxf") } };
}

/** What is wrong with the file, in words; empty when nothing is. */
export function checkXlsx(bytes: Uint8Array): string[] {
  const out: string[] = [];
  let files: Map<string, Buffer>;
  try {
    files = unzip(bytes);
  } catch (e) {
    return [String(e)];
  }
  const xml = new Map<string, Node>();
  for (const [name, data] of files) {
    if (!/\.(xml|rels|vml)$/i.test(name)) continue;
    try {
      xml.set(name, parseStrict(data.toString("utf8")));
    } catch (e) {
      out.push(`${name}: ${String(e)}`);
    }
  }
  const types = xml.get("[Content_Types].xml");
  if (types === undefined) return [...out, "no content types"];
  const defaults = new Set(
    kidsOf(types, "Default").map((d) => d.attrs.Extension?.toLowerCase()),
  );
  const overrides = kidsOf(types, "Override").map(
    (o) => o.attrs.PartName ?? "",
  );
  for (const o of twice(overrides)) out.push(`content type of ${o} twice`);
  for (const o of overrides)
    if (!files.has(o.slice(1))) out.push(`content type of a missing part ${o}`);
  for (const name of files.keys())
    if (
      name !== "[Content_Types].xml" &&
      !overrides.includes(`/${name}`) &&
      !defaults.has(name.split(".").pop()?.toLowerCase())
    )
      out.push(`no content type for ${name}`);
  const relsOf = (part: string): Map<string, string> => {
    const cut = part.lastIndexOf("/") + 1;
    const root = xml.get(`${part.slice(0, cut)}_rels/${part.slice(cut)}.rels`);
    const list = kidsOf(root, "Relationship");
    for (const id of twice(list.map((r) => r.attrs.Id ?? "")))
      out.push(`${part}: relationship ${id} twice`);
    const targets = new Map<string, string>();
    for (const r of list) {
      if (r.attrs.TargetMode === "External") {
        targets.set(r.attrs.Id ?? "", "external");
        continue;
      }
      const to = resolve(part, r.attrs.Target ?? "");
      if (!files.has(to)) out.push(`${part}: no target ${to}`);
      targets.set(r.attrs.Id ?? "", to);
    }
    return targets;
  };
  const books = kidsOf(types, "Override")
    .filter((o) => o.attrs.ContentType?.endsWith("sheet.main+xml"))
    .map((o) => o.attrs.PartName?.slice(1));
  const wbPath = [...relsOf("").values()].find((t) => books.includes(t));
  const wb = wbPath === undefined ? undefined : xml.get(wbPath);
  if (wbPath === undefined || wb === undefined) return [...out, "no workbook"];
  const wbRels = relsOf(wbPath);
  for (const name of files.keys())
    if (!name.endsWith(".rels") && name !== wbPath) relsOf(name);
  // Every r:id of every part resolves.
  for (const [name, root] of xml) {
    if (name.endsWith(".rels") || name === "[Content_Types].xml") continue;
    const rels = relsOf(name);
    const visit = (n: Node): void => {
      for (const [k, v] of Object.entries(n.attrs))
        if (/^\w+:(id|embed|link)$/.test(k) && /^r/.test(k) && !rels.has(v))
          out.push(`${name}: ${n.name} points at a missing ${v}`);
      n.kids.forEach(visit);
    };
    visit(root);
  }
  out.push(...checkOrder(wb.kids, WORKBOOK_BLOCKS, "workbook"));
  const partOf = (kind: RegExp): Node | undefined =>
    xml.get([...wbRels.values()].find((t) => kind.test(t)) ?? "");
  const styles = partOf(/styles\.xml$/i);
  const checked = styles && checkStyles(styles);
  if (checked) out.push(...checked.problems);
  const st: Styles = {
    ...(checked?.st ?? { xfs: 1, dxfs: 0 }),
    strings: kidsOf(partOf(/sharedStrings\.xml$/i), "si").length,
  };
  const sheets = kidsOf(kid(wb, "sheets"), "sheet");
  for (const n of twice(sheets.map((s) => (s.attrs.name ?? "").toLowerCase())))
    out.push(`tab ${n} twice`);
  for (const n of twice(sheets.map((s) => s.attrs.sheetId ?? "")))
    out.push(`sheetId ${n} twice`);
  for (const s of sheets) {
    const id = Object.entries(s.attrs).find(([k]) => /:id$/.test(k))?.[1];
    const root = xml.get(wbRels.get(id ?? "") ?? "");
    if (root === undefined) out.push(`tab ${s.attrs.name} has no part`);
    else if (root.name === "worksheet")
      out.push(...checkSheet(root, s.attrs.name ?? "", st));
  }
  const names = kidsOf(kid(wb, "definedNames"), "definedName");
  for (const n of twice(
    names.map((d) => `${d.attrs.name}/${d.attrs.localSheetId ?? ""}`),
  ))
    out.push(`name ${n} twice`);
  for (const d of names)
    out.push(...checkFormula(d.text, `name ${d.attrs.name}`));
  for (const [name, root] of xml) {
    if (root.name !== "table") continue;
    const a = area(root.attrs.ref ?? "");
    const columns = kidsOf(kid(root, "tableColumns"), "tableColumn").length;
    if (columns !== a.c2 - a.c1 + 1) out.push(`${name}: columns of the table`);
  }
  return [...new Set(out)];
}
