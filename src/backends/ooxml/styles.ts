// Cell formats: the fill and number format of one, derived copies and the
// formats of conditional rules (excel LLD §4.3, §4.5).
import { builtInFormat, isDateFormat } from "./number-format";
import {
  attr,
  child,
  clone,
  element,
  elements,
  localName,
  parseXml,
  prefixOf,
  serialize,
  serializeDocument,
  setAttr,
  type XmlDocument,
  type XmlElement,
} from "./xml";

export const EMPTY_STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

const ORDER = [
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
];

/** The default palette of indexed colours, 0 to 63. */
const PALETTE = (
  "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF " +
  "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF " +
  "800000 008000 000080 808000 800080 008080 C0C0C0 808080 " +
  "9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF " +
  "000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF " +
  "00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 " +
  "3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 " +
  "003366 339966 003300 333300 993300 993366 333399 333333"
).split(" ");

/** `theme="n"` counts the scheme's colours with each dark/light pair swapped. */
const THEME_ORDER = [
  "lt1",
  "dk1",
  "lt2",
  "dk2",
  "accent1",
  "accent2",
  "accent3",
  "accent4",
  "accent5",
  "accent6",
  "hlink",
  "folHlink",
];

/** Lightens (positive) or darkens the HSL lightness, as the format defines tint. */
function tinted(hex: string, tint: number): string {
  const [r, g, b] = [0, 2, 4].map(
    (i) => parseInt(hex.slice(i, i + 2), 16) / 255,
  ) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0)
    h =
      max === r
        ? ((g - b) / d + 6) % 6
        : max === g
          ? (b - r) / d + 2
          : (r - g) / d + 4;
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const rgb = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ][Math.floor(h) % 6] as number[];
  return rgb
    .map((v) =>
      Math.round((v + l - c / 2) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
}

function themeColors(theme: string | null): string[] {
  if (theme === null) return [];
  const scheme = (function find(e: XmlElement): XmlElement | undefined {
    if (localName(e.name) === "clrScheme") return e;
    for (const c of elements(e)) {
      const found = find(c);
      if (found) return found;
    }
    return undefined;
  })(parseXml(theme).root);
  if (!scheme) return [];
  return THEME_ORDER.map((name) => {
    const color = elements(child(scheme, name) ?? scheme)[0];
    if (!color) return "";
    return attr(color, "val") && localName(color.name) === "srgbClr"
      ? (attr(color, "val") as string)
      : (attr(color, "lastClr") ?? "");
  });
}

export class Styles {
  private readonly doc: XmlDocument;
  private readonly theme: string | null;
  private themes: string[] | undefined;
  private xfList: XmlElement[] | undefined;
  private readonly dateStyles = new Map<number, number>();
  dirty = false;

  constructor(xml: string, theme: string | null = null) {
    this.doc = parseXml(xml);
    this.theme = theme;
  }

  toXml(): string {
    return serializeDocument(this.doc);
  }

  private section(name: string): XmlElement {
    const root = this.doc.root;
    let found = child(root, name);
    if (!found) {
      found = element(`${prefixOf(root.name)}${name}`, { count: 0 });
      const rank = ORDER.indexOf(name);
      const at = root.children.findIndex(
        (c) => typeof c !== "string" && ORDER.indexOf(localName(c.name)) > rank,
      );
      root.children.splice(at < 0 ? root.children.length : at, 0, found);
      this.dirty = true;
    }
    return found;
  }

  private push(list: XmlElement, item: XmlElement): number {
    if (list.close === "") {
      list.open = list.open.replace(/\s*\/>$/, ">");
      list.close = `</${list.name}>`;
    }
    list.children.push(item);
    const n = elements(list).length;
    setAttr(list, "count", n);
    this.dirty = true;
    return n - 1;
  }

  private get xfs(): XmlElement[] {
    this.xfList ??= elements(this.section("cellXfs"), "xf");
    return this.xfList;
  }

  private numFmtId(xf: number): number {
    const found = this.xfs[xf];
    return found ? Number(attr(found, "numFmtId") ?? 0) : 0;
  }

  numberFormat(xf: number): string {
    const id = this.numFmtId(xf);
    const list = child(this.doc.root, "numFmts");
    const own =
      list && elements(list).find((f) => Number(attr(f, "numFmtId")) === id);
    return own ? (attr(own, "formatCode") ?? "General") : builtInFormat(id);
  }

  isDate(xf: number): boolean {
    return isDateFormat(this.numberFormat(xf));
  }

  /** `#RRGGBB` of a colour element; null when it names none. */
  private color(c: XmlElement | undefined): string | null {
    if (!c) return null;
    let hex = attr(c, "rgb")?.slice(-6);
    const theme = attr(c, "theme");
    const indexed = attr(c, "indexed");
    if (theme !== undefined) {
      this.themes ??= themeColors(this.theme);
      hex = this.themes[Number(theme)];
    } else if (indexed !== undefined) {
      const colors = child(this.doc.root, "colors");
      const own = colors && child(colors, "indexedColors");
      const entry = own && elements(own)[Number(indexed)];
      hex = own
        ? entry && attr(entry, "rgb")?.slice(-6)
        : PALETTE[Number(indexed)];
    }
    if (!hex) return null;
    const tint = Number(attr(c, "tint") ?? 0);
    return `#${(tint === 0 ? hex : tinted(hex, tint)).toUpperCase()}`;
  }

  /** The fill of a cell format; no fill and white are no colour. */
  fill(xf: number): string | null {
    const found = this.xfs[xf];
    if (!found) return null;
    const fills = elements(this.section("fills"), "fill");
    const fill = fills[Number(attr(found, "fillId") ?? 0)];
    const pattern = fill && child(fill, "patternFill");
    if (!pattern || (attr(pattern, "patternType") ?? "none") === "none")
      return null;
    const color = this.color(child(pattern, "fgColor"));
    return color === "#FFFFFF" ? null : color;
  }

  private addXf(xf: XmlElement): number {
    const n = this.push(this.section("cellXfs"), xf);
    this.xfList = undefined;
    return n;
  }

  private copyOf(xf: number): XmlElement {
    const base = this.xfs[xf];
    return base
      ? clone(base)
      : element(`${prefixOf(this.doc.root.name)}xf`, {
          numFmtId: 0,
          fontId: 0,
          fillId: 0,
          borderId: 0,
          xfId: 0,
        });
  }

  private formatId(code: string): number {
    const list = this.section("numFmts");
    const found = elements(list).find((f) => attr(f, "formatCode") === code);
    if (found) return Number(attr(found, "numFmtId"));
    const id =
      Math.max(163, ...elements(list).map((f) => Number(attr(f, "numFmtId")))) +
      1;
    this.push(
      list,
      element(`${prefixOf(list.name)}numFmt`, {
        numFmtId: id,
        formatCode: code,
      }),
    );
    return id;
  }

  /** `xf` itself when it shows a date, else its copy with `yyyy-mm-dd`: one per source. */
  dateStyle(xf: number): number {
    if (this.isDate(xf)) return xf;
    let made = this.dateStyles.get(xf);
    if (made === undefined) {
      const copy = this.copyOf(xf);
      setAttr(copy, "numFmtId", this.formatId("yyyy-mm-dd"));
      setAttr(copy, "applyNumberFormat", 1);
      const same = serialize(copy);
      const at = this.xfs.findIndex((x) => serialize(x) === same);
      made = at >= 0 ? at : this.addXf(copy);
      this.dateStyles.set(xf, made);
    }
    return made;
  }

  private entry(listName: string, xml: string): number {
    const list = this.section(listName);
    const at = elements(list).findIndex((e) => serialize(e) === xml);
    return at >= 0 ? at : this.push(list, parseXml(xml).root);
  }

  private tag(name: string): string {
    return `${prefixOf(this.doc.root.name)}${name}`;
  }

  private solid(color: string, both: boolean): string {
    const argb = `FF${color.slice(1).toUpperCase()}`;
    const t = (n: string) => this.tag(n);
    const bg = both
      ? `<${t("bgColor")} rgb="${argb}"/>`
      : `<${t("bgColor")} indexed="64"/>`;
    return `<${t("fill")}><${t("patternFill")} patternType="solid"><${t("fgColor")} rgb="${argb}"/>${bg}</${t("patternFill")}></${t("fill")}>`;
  }

  /** The `dxf` of a colour rule; an equal entry is reused, none is ever removed. */
  dxf(color: string): number {
    return this.entry(
      "dxfs",
      `<${this.tag("dxf")}>${this.solid(color, true)}</${this.tag("dxf")}>`,
    );
  }

  /** The colour a `dxf` fills with. */
  dxfFill(id: number): string | null {
    const dxfs = child(this.doc.root, "dxfs");
    const fill = dxfs && child(elements(dxfs)[id] ?? dxfs, "fill");
    const pattern = fill && child(fill, "patternFill");
    if (!pattern) return null;
    return (
      this.color(child(pattern, "bgColor")) ??
      this.color(child(pattern, "fgColor"))
    );
  }

  /** A cell format with a solid fill, as the Color cells of a new tracker have. */
  fillStyle(color: string): number {
    const xf = this.copyOf(0);
    setAttr(xf, "fillId", this.entry("fills", this.solid(color, false)));
    setAttr(xf, "applyFill", 1);
    const same = serialize(xf);
    const at = this.xfs.findIndex((x) => serialize(x) === same);
    return at >= 0 ? at : this.addXf(xf);
  }

  /** Bold, grey, with a bottom border: the header of a tab we add. */
  headerStyle(): number {
    const t = (n: string) => this.tag(n);
    const font = this.entry(
      "fonts",
      `<${t("font")}><${t("b")}/><${t("sz")} val="11"/><${t("name")} val="Calibri"/></${t("font")}>`,
    );
    const border = this.entry(
      "borders",
      `<${t("border")}><${t("left")}/><${t("right")}/><${t("top")}/><${t("bottom")} style="thin"/><${t("diagonal")}/></${t("border")}>`,
    );
    const xf = this.copyOf(0);
    setAttr(xf, "fontId", font);
    setAttr(xf, "borderId", border);
    setAttr(xf, "fillId", this.entry("fills", this.solid("#F1F3F4", false)));
    for (const a of ["applyFont", "applyBorder", "applyFill"])
      setAttr(xf, a, 1);
    const same = serialize(xf);
    const at = this.xfs.findIndex((x) => serialize(x) === same);
    return at >= 0 ? at : this.addXf(xf);
  }
}
