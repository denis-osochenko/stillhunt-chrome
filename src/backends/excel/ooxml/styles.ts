/** The styles part (excel LLD §4.4, §4.5): entries are read by index and only ever added. */
import { resolveColor } from "./colors";
import {
  nodeXml,
  styleNode,
  type StyleDef,
  type StyleNode,
} from "./line/style-node";
import { BUILTIN_FORMATS } from "./number-format";
import {
  appendTo,
  escape,
  parseXml,
  setAttr,
  splice,
  type Edit,
  type El,
} from "./xml";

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

export const EMPTY_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** What a style derived from another one changes. */
interface Difference {
  numFmtId?: number;
  fontId?: number;
  fillId?: number;
  borderId?: number;
}

/** Built-in formats Excel shows as the user's region writes them; a code of the same text does not. */
const REGIONAL: ReadonlySet<number> = new Set([14, 22]);

const WHITE = "#FFFFFF";
const argb = (hex: string): string => `FF${hex.slice(1).toUpperCase()}`;

export class Styles {
  private root: El;
  private readonly derived = new Map<string, number>();

  constructor(
    text: string,
    private readonly theme: readonly (string | null)[],
  ) {
    this.root = parseXml(text);
  }

  get text(): string {
    return this.root.src;
  }

  private items(block: string): El[] {
    return this.root.child(block)?.children ?? [];
  }

  private edit(edits: Edit[]): void {
    this.root = parseXml(splice(this.root.src, edits));
  }

  /** Adds an item to a block, making the block at its place when it is missing; the item's index. */
  private add(block: string, item: string): number {
    const p = this.root.prefix;
    const xml = item.replace(/<(\/?)(?=\w)/g, `<$1${p}`);
    const el = this.root.child(block);
    if (el === undefined) {
      const place = ORDER.indexOf(block);
      const next = this.root.children.find(
        (c) => ORDER.indexOf(c.name) > place,
      );
      const made = `<${p}${block} count="1">${xml}</${p}${block}>`;
      this.edit([
        next === undefined
          ? appendTo(this.root, made)
          : { start: next.start, end: next.start, text: made },
      ]);
      return 0;
    }
    const index = el.children.length;
    this.edit([setAttr(el, "count", String(index + 1)), appendTo(el, xml)]);
    return index;
  }

  /** The index of an equal item, or of a new one. */
  private ensure(block: string, item: string): number {
    const p = this.root.prefix;
    const xml = item.replace(/<(\/?)(?=\w)/g, `<$1${p}`);
    const found = this.items(block).findIndex((i) => i.outer === xml);
    return found >= 0 ? found : this.add(block, item);
  }

  private xf(style: number): El | undefined {
    return this.items("cellXfs")[style];
  }

  /** The format code of a style; `General` for an unknown one. */
  numberFormat(style: number): string {
    const id = Number(this.xf(style)?.attr("numFmtId") ?? 0);
    const own = this.items("numFmts").find(
      (f) => Number(f.attr("numFmtId")) === id,
    );
    return own?.attr("formatCode") ?? BUILTIN_FORMATS[id] ?? "General";
  }

  private palette(): string[] | null {
    const own = this.root.child("colors")?.child("indexedColors");
    return own?.children.map((c) => c.attr("rgb") ?? "") ?? null;
  }

  private color(el: El | undefined): string | null {
    return resolveColor(el, this.theme, this.palette());
  }

  /** `#RRGGBB` of a style's solid fill; null for none, another pattern or white. */
  fillColor(style: number): string | null {
    const id = Number(this.xf(style)?.attr("fillId") ?? 0);
    const pattern = this.items("fills")[id]?.child("patternFill");
    if (pattern?.attr("patternType") !== "solid") return null;
    const color = this.color(pattern.child("fgColor"));
    return color === WHITE ? null : color;
  }

  private derive(style: number, d: Difference): number {
    const key = JSON.stringify([style, d]);
    const known = this.derived.get(key);
    if (known !== undefined) return known;
    const base = this.xf(style);
    const src =
      base === undefined
        ? '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
        : base.outer
            .replaceAll(`<${this.root.prefix}`, "<")
            .replaceAll(`</${this.root.prefix}`, "</");
    let xml = src;
    const set = (name: string, value: string): void => {
      xml = splice(xml, [setAttr(parseXml(xml), name, value)]);
    };
    for (const [id, apply] of [
      ["numFmtId", "applyNumberFormat"],
      ["fontId", "applyFont"],
      ["fillId", "applyFill"],
      ["borderId", "applyBorder"],
    ] as const) {
      const value = d[id];
      if (value === undefined) continue;
      set(id, String(value));
      set(apply, "1");
    }
    const index = this.ensure("cellXfs", xml);
    this.derived.set(key, index);
    return index;
  }

  /** The style with another number format on top of it. */
  withNumberFormat(style: number, code: string): number {
    if (this.numberFormat(style) === code) return style;
    const own = this.items("numFmts");
    let id = own.find((f) => f.attr("formatCode") === code)?.attr("numFmtId");
    if (id === undefined) {
      id = String(
        Math.max(163, ...own.map((f) => Number(f.attr("numFmtId") ?? 0))) + 1,
      );
      this.add(
        "numFmts",
        `<numFmt numFmtId="${id}" formatCode="${escape(code)}"/>`,
      );
    }
    return this.derive(style, { numFmtId: Number(id) });
  }

  /** The style with a solid fill. */
  withFill(style: number, hex: string): number {
    const fillId = this.ensure(
      "fills",
      `<fill><patternFill patternType="solid"><fgColor rgb="${argb(hex)}"/><bgColor indexed="64"/></patternFill></fill>`,
    );
    return this.derive(style, { fillId });
  }

  /** The header row of a tab made here: bold on grey with a line below. */
  headerStyle(fill: string): number {
    const font = this.items("fonts")[0];
    const p = this.root.prefix;
    const inner = (font?.inner ?? "")
      .replaceAll(`<${p}`, "<")
      .replaceAll(`</${p}`, "</")
      .replace(/<b(?:\s[^>]*)?\/>/, "");
    const fontId = this.ensure("fonts", `<font><b/>${inner}</font>`);
    const borderId = this.ensure(
      "borders",
      `<border><left/><right/><top/><bottom style="thin"><color auto="1"/></bottom><diagonal/></border>`,
    );
    return this.derive(this.withFill(0, fill), { fontId, borderId });
  }

  /** The fill colour of a conditional format; `bgColor` is the one that shows. */
  dxfColor(index: number): string | null {
    const pattern = this.items("dxfs")
      [index]?.child("fill")
      ?.child("patternFill");
    return (
      this.color(pattern?.child("bgColor")) ??
      this.color(pattern?.child("fgColor"))
    );
  }

  /** The conditional format that only fills with `hex`: an equal one, or a new one. */
  dxf(hex: string): number {
    const rgb = argb(hex);
    return this.ensure(
      "dxfs",
      `<dxf><fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor rgb="${rgb}"/></patternFill></fill></dxf>`,
    );
  }

  /** An element of this file, or of a string of it, as data with its colours resolved. */
  node(el: El): StyleNode {
    return styleNode(el, this.theme, this.palette());
  }

  /** What a style looks like, without any number of this file. */
  describe(style: number): StyleDef {
    const xf = this.xf(style);
    const item = (block: string, name: string, id: string): StyleNode => {
      const el = this.items(block)[Number(xf?.attr(id) ?? 0)];
      return el === undefined ? { n: name } : this.node(el);
    };
    const own = (name: "alignment" | "protection"): object => {
      const el = xf?.child(name);
      return el === undefined ? {} : { [name]: this.node(el) };
    };
    const id = Number(xf?.attr("numFmtId") ?? 0);
    const quoted = xf?.attr("quotePrefix");
    return {
      num: this.isNumbered(id)
        ? { id }
        : { code: this.numberFormat(style) || "General" },
      font: item("fonts", "font", "fontId"),
      fill: item("fills", "fill", "fillId"),
      border: item("borders", "border", "borderId"),
      ...own("alignment"),
      ...own("protection"),
      ...(quoted === "1" || quoted === "true" ? { quotePrefix: true } : {}),
    };
  }

  private ownFormat(id: number): string | undefined {
    return this.items("numFmts")
      .find((f) => Number(f.attr("numFmtId")) === id)
      ?.attr("formatCode");
  }

  /** Whether a format is known by its number and not by a code. */
  private isNumbered(id: number): boolean {
    if (id <= 0 || id >= 164 || this.ownFormat(id) !== undefined) return false;
    return REGIONAL.has(id) || BUILTIN_FORMATS[id] === undefined;
  }

  /** The number of a format code here, added when it is not there. */
  private formatId(code: string): number {
    if (code === "General") return 0;
    const builtin = Object.keys(BUILTIN_FORMATS)
      .map(Number)
      .find(
        (id) =>
          !REGIONAL.has(id) &&
          this.ownFormat(id) === undefined &&
          BUILTIN_FORMATS[id] === code,
      );
    if (builtin !== undefined) return builtin;
    const own = this.items("numFmts");
    const found = own.find((f) => f.attr("formatCode") === code);
    if (found !== undefined) return Number(found.attr("numFmtId"));
    const id =
      Math.max(163, ...own.map((f) => Number(f.attr("numFmtId") ?? 0))) + 1;
    this.add(
      "numFmts",
      `<numFmt numFmtId="${id}" formatCode="${escape(code)}"/>`,
    );
    return id;
  }

  /** Items of a block by their look; the first of equal ones. */
  private lookup(
    block: string,
    look: (el: El, index: number) => unknown,
  ): Map<string, number> {
    const found = new Map<string, number>();
    this.items(block).forEach((el, i) => {
      const key = JSON.stringify(look(el, i));
      if (!found.has(key)) found.set(key, i);
    });
    return found;
  }

  /** For each look a style of this file: an equal one, or a new one. */
  stylesLike(defs: readonly StyleDef[]): number[] {
    const styles = this.lookup("cellXfs", (_, i) => this.describe(i));
    // A file without the block has its one default style.
    if (styles.size === 0) styles.set(JSON.stringify(this.describe(0)), 0);
    const itemsOf = (block: string): ((node: StyleNode) => number) => {
      const known = this.lookup(block, (el) => this.node(el));
      return (node) => {
        const key = JSON.stringify(node);
        const index = known.get(key) ?? this.add(block, nodeXml(node));
        known.set(key, index);
        return index;
      };
    };
    const font = itemsOf("fonts");
    const fill = itemsOf("fills");
    const border = itemsOf("borders");
    return defs.map((def) => {
      const key = JSON.stringify(def);
      let style = styles.get(key);
      if (style === undefined) {
        style = this.addStyle(
          def,
          font(def.font),
          fill(def.fill),
          border(def.border),
        );
        styles.set(key, style);
      }
      return style;
    });
  }

  private addStyle(
    def: StyleDef,
    font: number,
    fill: number,
    border: number,
  ): number {
    let num: number;
    if ("code" in def.num) num = this.formatId(def.num.code);
    // A file that redefines the number would show its own code; without a known one it is still closest.
    else if (
      this.ownFormat(def.num.id) === undefined ||
      BUILTIN_FORMATS[def.num.id] === undefined
    )
      num = def.num.id;
    else num = this.formatId(BUILTIN_FORMATS[def.num.id] as string);
    const flag = (name: string, on: unknown): string =>
      on ? ` ${name}="1"` : "";
    const inner = [def.alignment, def.protection]
      .map((n) => (n === undefined ? "" : nodeXml(n)))
      .join("");
    const attrs =
      `numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"` +
      flag("quotePrefix", def.quotePrefix) +
      flag("applyNumberFormat", num) +
      flag("applyFont", font) +
      flag("applyFill", fill) +
      flag("applyBorder", border) +
      flag("applyAlignment", def.alignment) +
      flag("applyProtection", def.protection);
    return this.add(
      "cellXfs",
      inner === "" ? `<xf ${attrs}/>` : `<xf ${attrs}>${inner}</xf>`,
    );
  }
}
