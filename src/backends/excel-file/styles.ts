/**
 * Reads and writes `xl/styles.xml` (HLD §6.1): the cell formats the tracker
 * needs on top of whatever the user's file already has. Existing fonts, fills,
 * borders and formats are reused when they match, so a save never reformats
 * anything the user did not ask for; new entries are appended and counted.
 */
import type { XlSheet, Xlsx } from "./xlsx";
import { STYLES_PART, cellEl, markDirty, parsePart, xmlDecl } from "./xlsx";
import {
  attr,
  childrenNamed,
  element,
  find,
  rootOf,
  serializeXml,
  setAttr,
  type XmlElement,
} from "./xml";
import { colourArgb } from "./theme";

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
/** The date format the tracker writes, as in the Google Sheets backend. */
export const DATE_CODE = "yyyy-mm-dd";
const HEADER_FILL = "FFF1F3F4";

const SECTION_ORDER = [
  "numFmts",
  "fonts",
  "fills",
  "borders",
  "cellStyleXfs",
  "cellXfs",
  "cellStyles",
  "dxfs",
  "tableStyles",
  "colors",
  "extLst",
] as const;

const caches = new WeakMap<Xlsx, Map<string, number>>();

const encoder = new TextEncoder();

function cache(x: Xlsx): Map<string, number> {
  let map = caches.get(x);
  if (map === undefined) {
    map = new Map();
    caches.set(x, map);
  }
  return map;
}

/** The styles root, creating a minimal styleSheet when the file has none. */
export function stylesRoot(x: Xlsx): XmlElement {
  const existing = rootOf(parsePart(x, STYLES_PART) ?? []);
  if (existing !== null) return existing;
  const root = element("styleSheet");
  root.attrs.push({ name: "xmlns", quote: '"', value: NS });
  const nodes = [xmlDecl(), root];
  x.parts.set(STYLES_PART, encoder.encode(serializeXml(nodes)));
  x.docs.set(STYLES_PART, nodes);
  return root;
}

function section(x: Xlsx, name: string): XmlElement | null {
  return childrenNamed(stylesRoot(x), name)[0] ?? null;
}

function ensureSection(x: Xlsx, name: string): XmlElement {
  const existing = section(x, name);
  if (existing !== null) return existing;
  const created = element(name);
  const root = stylesRoot(x);
  const rank = (n: XmlElement): number => {
    const i = (SECTION_ORDER as readonly string[]).indexOf(n.name);
    return i === -1 ? SECTION_ORDER.length : i;
  };
  const at = root.children.findIndex(
    (c) => c.kind === "element" && rank(c) > rank(created),
  );
  if (at === -1) root.children.push(created);
  else root.children.splice(at, 0, created);
  markDirty(x, STYLES_PART);
  return created;
}

function recount(x: Xlsx, name: string): void {
  const list = section(x, name);
  if (list === null) return;
  setAttr(
    list,
    "count",
    String(list.children.filter((c) => c.kind === "element").length),
  );
}

/** The `cellXfs` entry at an index, or null (including past the end). */
export function xfAt(x: Xlsx, index: number): XmlElement | null {
  const list = section(x, "cellXfs");
  if (list === null) return null;
  return childrenNamed(list, "xf")[index] ?? null;
}

function ensureXf0(x: Xlsx): XmlElement {
  const list = ensureSection(x, "cellXfs");
  const xfs = childrenNamed(list, "xf");
  const first = xfs[0];
  if (first !== undefined) return first;
  const xf = defaultXf();
  list.children.push(xf);
  markDirty(x, STYLES_PART);
  return xf;
}

function defaultXf(): XmlElement {
  const xf = element("xf");
  const defaults: readonly (readonly [string, string])[] = [
    ["numFmtId", "0"],
    ["fontId", "0"],
    ["fillId", "0"],
    ["borderId", "0"],
    ["xfId", "0"],
  ];
  for (const [name, value] of defaults) setAttr(xf, name, value);
  return xf;
}

function cloneXf(source: XmlElement): XmlElement {
  const xf = element("xf");
  for (const a of source.attrs)
    xf.attrs.push({ name: a.name, quote: '"', value: a.value });
  return xf;
}

function pushXf(x: Xlsx, xf: XmlElement): number {
  const list = ensureSection(x, "cellXfs");
  list.children.push(xf);
  recount(x, "cellXfs");
  return childrenNamed(list, "xf").length - 1;
}

function customNumFmts(x: Xlsx): Map<number, string> {
  const out = new Map<number, string>();
  const list = section(x, "numFmts");
  if (list !== null)
    for (const nf of childrenNamed(list, "numFmt")) {
      const id = Number(attr(nf, "numFmtId") ?? "0");
      const code = attr(nf, "formatCode");
      if (code !== undefined) out.set(id, code);
    }
  return out;
}

// Built-in number formats that are dates or times (ECMA-376 §18.8.30).
const BUILTIN_DATE: readonly (readonly [number, number])[] = [
  [14, 22],
  [27, 36],
  [45, 47],
  [50, 58],
];

function numFmtIsDate(id: number, code: string | undefined): boolean {
  if (BUILTIN_DATE.some(([lo, hi]) => id >= lo && id <= hi)) return true;
  if (code === undefined) return false;
  return /[ymd]/i.test(code.replace(/"[^"]*"/g, ""));
}

/** True when a cell format shows dates. */
export function xfIsDate(x: Xlsx, xf: XmlElement | null): boolean {
  if (xf === null) return false;
  const id = Number(attr(xf, "numFmtId") ?? "0");
  return numFmtIsDate(id, customNumFmts(x).get(id));
}

function dateNumFmtId(x: Xlsx): number {
  for (const [id, code] of customNumFmts(x))
    if (/[y]/i.test(code) && /[md]/i.test(code)) return id;
  const list = ensureSection(x, "numFmts");
  const used = childrenNamed(list, "numFmt").reduce(
    (max, nf) => Math.max(max, Number(attr(nf, "numFmtId") ?? "0")),
    163,
  );
  const id = used + 1;
  const nf = element("numFmt");
  setAttr(nf, "numFmtId", String(id));
  setAttr(nf, "formatCode", DATE_CODE);
  list.children.push(nf);
  recount(x, "numFmts");
  markDirty(x, STYLES_PART);
  return id;
}

/**
 * The cell format index that shows dates, based on `base`: `base` itself when
 * it already formats dates, otherwise a copy of it with a date format.
 */
export function dateXfIndex(x: Xlsx, base: number): number {
  const key = `date:${base}`;
  const hit = cache(x).get(key);
  if (hit !== undefined) return hit;
  const baseXf = xfAt(x, base) ?? ensureXf0(x);
  let index = base;
  if (!xfIsDate(x, baseXf)) {
    const xf = cloneXf(baseXf);
    setAttr(xf, "numFmtId", String(dateNumFmtId(x)));
    index = pushXf(x, xf);
    markDirty(x, STYLES_PART);
  }
  cache(x).set(key, index);
  return index;
}

/**
 * Give a cell the date format (keeping its font, fill and border), for cells
 * the backend writes a date into. Call after the value is written.
 */
export function ensureDateStyle(
  x: Xlsx,
  sheet: XlSheet,
  row: number,
  col: number,
): void {
  const cell = cellEl(x, sheet, row, col);
  if (cell === null) return;
  const base = Number(attr(cell, "s") ?? "0");
  const next = dateXfIndex(x, base);
  const current = attr(cell, "s");
  if (current === undefined || Number(current) !== next)
    setAttr(cell, "s", String(next));
  markDirty(x, sheet.path);
}

function boldFontId(x: Xlsx): number {
  const list = ensureSection(x, "fonts");
  const fonts = childrenNamed(list, "font");
  const found = fonts.findIndex((f) =>
    childrenNamed(f, "b").some((b) => attr(b, "val") !== "0"),
  );
  if (found !== -1) return found;
  const font = element("font");
  const b = element("b");
  font.children.push(b);
  const sz = element("sz");
  setAttr(sz, "val", "11");
  font.children.push(sz);
  const name = element("name");
  setAttr(name, "val", "Calibri");
  font.children.push(name);
  list.children.push(font);
  recount(x, "fonts");
  markDirty(x, STYLES_PART);
  return childrenNamed(list, "font").length - 1;
}

function solidFillId(x: Xlsx, rgb: string): number {
  const list = ensureSection(x, "fills");
  const fills = childrenNamed(list, "fill");
  const found = fills.findIndex((f) => {
    const pf = find(f, "patternFill");
    if (pf === null || attr(pf, "patternType") !== "solid") return false;
    const fg = find(pf, "fgColor");
    return fg !== null && attr(fg, "rgb")?.toUpperCase() === rgb;
  });
  if (found !== -1) return found;
  const fill = element("fill");
  const pf = element("patternFill");
  setAttr(pf, "patternType", "solid");
  const fg = element("fgColor");
  setAttr(fg, "rgb", rgb);
  pf.children.push(fg);
  const bg = element("bgColor");
  setAttr(bg, "indexed", "64");
  pf.children.push(bg);
  fill.children.push(pf);
  list.children.push(fill);
  recount(x, "fills");
  markDirty(x, STYLES_PART);
  return childrenNamed(list, "fill").length - 1;
}

function bottomBorderId(x: Xlsx): number {
  const list = ensureSection(x, "borders");
  const borders = childrenNamed(list, "border");
  const found = borders.findIndex((b) => {
    const bottom = childrenNamed(b, "bottom")[0];
    return bottom !== undefined && attr(bottom, "style") === "thin";
  });
  if (found !== -1) return found;
  const border = element("border");
  const bottom = element("bottom");
  setAttr(bottom, "style", "thin");
  border.children.push(bottom);
  list.children.push(border);
  recount(x, "borders");
  markDirty(x, STYLES_PART);
  return childrenNamed(list, "border").length - 1;
}

/** The cell format index of the bold grey header row, created when needed. */
export function headerXfIndex(x: Xlsx): number {
  const hit = cache(x).get("header");
  if (hit !== undefined) return hit;
  const base = xfAt(x, 0) ?? ensureXf0(x);
  const xf = cloneXf(base);
  setAttr(xf, "fontId", String(boldFontId(x)));
  setAttr(xf, "fillId", String(solidFillId(x, HEADER_FILL)));
  setAttr(xf, "borderId", String(bottomBorderId(x)));
  const index = pushXf(x, xf);
  markDirty(x, STYLES_PART);
  cache(x).set("header", index);
  return index;
}

/** The cell format index of a solid fill of `rgb` (`#RRGGBB`), created when needed. */
export function solidFillXfIndex(x: Xlsx, rgb: string): number {
  const key = `fill:${rgb}`;
  const hit = cache(x).get(key);
  if (hit !== undefined) return hit;
  const base = xfAt(x, 0) ?? ensureXf0(x);
  const xf = cloneXf(base);
  setAttr(
    xf,
    "fillId",
    String(solidFillId(x, `FF${rgb.replace(/^#/, "").toUpperCase()}`)),
  );
  const index = pushXf(x, xf);
  markDirty(x, STYLES_PART);
  cache(x).set(key, index);
  return index;
}

/** ARGB (`RRGGBB` or `AARRGGBB`) to `#RRGGBB`; white and null-ish are "not coloured". */
export function argbToHex(rgb: string): string | null {
  const s = rgb.replace(/^#/, "").toUpperCase();
  const hex = s.length === 8 ? s.slice(2) : s;
  if (!/^[0-9A-F]{6}$/.test(hex) || hex === "FFFFFF") return null;
  return `#${hex}`;
}

/**
 * The fill colour of a cell as `#RRGGBB`, or null when it has no style, a
 * theme or indexed colour the file cannot resolve, a non-solid pattern, or
 * white (Categories tab). Theme fills resolve through the workbook's colour
 * scheme and indexed ones through the styles' palette (HLD §6.1).
 */
export function fillHexAt(
  x: Xlsx,
  sheet: XlSheet,
  row: number,
  col: number,
): string | null {
  const cell = cellEl(x, sheet, row, col);
  if (cell === null) return null;
  const s = attr(cell, "s");
  if (s === undefined) return null;
  const xf = xfAt(x, Number(s));
  if (xf === null) return null;
  const fillId = Number(attr(xf, "fillId") ?? "0");
  const fills = childrenNamed(section(x, "fills") ?? element("x"), "fill");
  const fill = fills[fillId];
  if (fill === undefined) return null;
  const pf = find(fill, "patternFill");
  if (pf === null || attr(pf, "patternType") !== "solid") return null;
  const fg = find(pf, "fgColor");
  if (fg === null) return null;
  const argb = colourArgb(x, fg);
  return argb === null ? null : argbToHex(argb);
}

/**
 * The dxf id of a conditional-format fill of `rgb` (a `#RRGGBB` category
 * colour), created when needed; reused for the same colour.
 */
export function dxfFillId(x: Xlsx, rgb: string): number {
  const argb = `FF${rgb.replace(/^#/, "").toUpperCase()}`;
  const list = ensureSection(x, "dxfs");
  const dxfs = childrenNamed(list, "dxf");
  const found = dxfs.findIndex((d) => {
    const bg = find(d, "bgColor");
    return bg !== null && attr(bg, "rgb")?.toUpperCase() === argb;
  });
  if (found !== -1) return found;
  const dxf = element("dxf");
  const fill = element("fill");
  const pf = element("patternFill");
  const bg = element("bgColor");
  setAttr(bg, "rgb", argb);
  pf.children.push(bg);
  fill.children.push(pf);
  dxf.children.push(fill);
  list.children.push(dxf);
  recount(x, "dxfs");
  markDirty(x, STYLES_PART);
  return childrenNamed(list, "dxf").length - 1;
}
