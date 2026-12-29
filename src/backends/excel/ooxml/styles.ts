/** Cell styles, differential fills and the colours behind them (excel LLD §4). */
import { ensureChild, type Parts } from "./parts";
import {
  attr,
  child,
  childrenOf,
  localName,
  make,
  setAttr,
  type XmlElement,
} from "./xml";

export interface StyleChange {
  numberFormat?: string;
  fill?: string;
  bold?: boolean;
  borderBottom?: boolean;
}

const CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml";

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
const BORDER_ORDER = [
  "start",
  "left",
  "end",
  "right",
  "top",
  "bottom",
  "diagonal",
  "vertical",
  "horizontal",
];

/** The formats that need no `numFmt` (ECMA-376 part 1, 18.8.30). */
const BUILT_IN: Record<number, string> = {
  0: "General",
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  5: '"$"#,##0_);("$"#,##0)',
  6: '"$"#,##0_);[Red]("$"#,##0)',
  7: '"$"#,##0.00_);("$"#,##0.00)',
  8: '"$"#,##0.00_);[Red]("$"#,##0.00)',
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  12: "# ?/?",
  13: "# ??/??",
  14: "mm-dd-yy",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "m/d/yy h:mm",
  37: "#,##0 ;(#,##0)",
  38: "#,##0 ;[Red](#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;[Red](#,##0.00)",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mmss.0",
  48: "##0.0E+0",
  49: "@",
};

/** Theme colours in the order of the scheme: dk1, lt1, dk2, lt2, accent1–6, links. */
const OFFICE_THEME = [
  "000000",
  "FFFFFF",
  "44546A",
  "E7E6E6",
  "4472C4",
  "ED7D31",
  "A5A5A5",
  "FFC000",
  "5B9BD5",
  "70AD47",
  "0563C1",
  "954F72",
];

/** The default palette of `indexed` colours; 64 and 65 are the system's text and background. */
const INDEXED = (
  "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF " +
  "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF " +
  "800000 008000 000080 808000 800080 008080 C0C0C0 808080 " +
  "9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF " +
  "000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF " +
  "00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 " +
  "3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 " +
  "003366 339966 003300 333300 993300 993366 333399 333333 " +
  "000000 FFFFFF"
).split(" ");

/** Lightens (tint > 0) or darkens a colour in HSL, as Excel does. */
function tinted(hex: string, tint: number): string {
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map(
    (i) => parseInt(hex.slice(i, i + 2), 16) / 255,
  );
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const newL = tint < 0 ? l * (1 + tint) : l + (1 - l) * tint;
  // Each channel keeps its place between grey and full colour.
  const room = (x: number) => 1 - Math.abs(2 * x - 1);
  const scale = room(l) === 0 ? 0 : room(newL) / room(l);
  return [r, g, b]
    .map((c) => Math.round((newL + (c - l) * scale) * 255))
    .map((n) => Math.min(255, Math.max(0, n)).toString(16).padStart(2, "0"))
    .join("");
}

/** Equal for elements that mean the same: attribute order and spacing aside. */
function signature(el: XmlElement): string {
  const attrs = el.attrs.map(([n, v]) => `${n}=${v}`).sort();
  return `<${localName(el)} ${attrs.join(" ")}>${childrenOf(el).map(signature).join("")}</>`;
}

const items = (list: XmlElement | undefined, name: string) =>
  list ? childrenOf(list, name) : [];

function solidFill(
  like: XmlElement,
  rgb: string,
  differential: boolean,
): XmlElement {
  const colour = (name: string) => make(like, name, { rgb });
  // A differential fill shows its background colour, a cell fill its foreground.
  const pattern = differential
    ? make(like, "patternFill", {}, [colour("bgColor")])
    : make(like, "patternFill", { patternType: "solid" }, [
        colour("fgColor"),
        make(like, "bgColor", { indexed: "64" }),
      ]);
  return make(like, "fill", {}, [pattern]);
}

const argb = (hex: string) => `FF${hex.replace("#", "").toUpperCase()}`;

export class Styles {
  private path: string | undefined;
  private readonly parts: Parts;
  private readonly workbook: string;
  private theme?: string[];

  constructor(parts: Parts, workbook: string) {
    this.parts = parts;
    this.workbook = workbook;
  }

  private find(): string | undefined {
    return (this.path ??= this.parts.related(this.workbook, "styles")[0]?.path);
  }

  private read(name: string): XmlElement | undefined {
    const path = this.find();
    return path ? child(this.parts.xml(path).root, name) : undefined;
  }

  /**
   * The stylesheet to add to, made when the package has none. It is marked
   * changed by `section` and `indexIn`, only when something is added.
   */
  private sheet(): XmlElement {
    let path = this.find();
    if (!path) {
      const folder = this.workbook.slice(0, this.workbook.lastIndexOf("/") + 1);
      path = `${folder}styles.xml`;
      const { root } = this.parts.xml(this.workbook);
      const ns =
        attr(root, "xmlns") ??
        "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
      this.parts.add(path, CONTENT_TYPE, defaultStyles(ns));
      this.parts.relate(this.workbook, "styles", path);
      this.path = path;
    }
    return this.parts.xml(path).root;
  }

  private touch(): void {
    this.parts.change(this.path as string);
  }

  private section(sheet: XmlElement, name: string): XmlElement {
    if (!child(sheet, name)) this.touch();
    return ensureChild(sheet, name, ORDER);
  }

  /** The index of an element equal to `el` in the list, appending it when there is none. */
  private indexIn(list: XmlElement, name: string, el: XmlElement): number {
    const all = childrenOf(list, name);
    const wanted = signature(el);
    const found = all.findIndex((other) => signature(other) === wanted);
    if (found >= 0) return found;
    this.touch();
    list.children.push(el);
    setAttr(list, "count", String(all.length + 1));
    return all.length;
  }

  private xf(styleId: number): XmlElement | undefined {
    return items(this.read("cellXfs"), "xf")[styleId];
  }

  formatCode(styleId: number): string {
    const xf = this.xf(styleId);
    const id = Number((xf && attr(xf, "numFmtId")) ?? 0);
    const own = items(this.read("numFmts"), "numFmt").find(
      (f) => Number(attr(f, "numFmtId")) === id,
    );
    const code = own && attr(own, "formatCode");
    if (code !== undefined) return code;
    // The rest of the reserved ids are the date formats of some locales.
    const localDate = (id >= 27 && id <= 36) || (id >= 50 && id <= 58);
    return BUILT_IN[id] ?? (localDate ? "mm-dd-yy" : "General");
  }

  private formatId(sheet: XmlElement, code: string): number {
    const list = child(sheet, "numFmts");
    const all = items(list, "numFmt");
    const own = all.find((f) => attr(f, "formatCode") === code);
    if (own) return Number(attr(own, "numFmtId"));
    const taken = all.map((f) => Number(attr(f, "numFmtId")));
    const builtIn = Object.entries(BUILT_IN).find(
      ([id, c]) => c === code && !taken.includes(Number(id)),
    );
    if (builtIn) return Number(builtIn[0]);
    const id = Math.max(163, ...taken) + 1;
    const target = this.section(sheet, "numFmts");
    this.touch();
    target.children.push(
      make(target, "numFmt", { numFmtId: String(id), formatCode: code }),
    );
    setAttr(target, "count", String(all.length + 1));
    return id;
  }

  /** A style like `styleId` with `change` applied; an equal one is reused. */
  derive(styleId: number, change: StyleChange): number {
    const sheet = this.sheet();
    const cellXfs = this.section(sheet, "cellXfs");
    const all = childrenOf(cellXfs, "xf");
    if (all.length === 0) {
      this.touch();
      all.push(make(cellXfs, "xf"));
      cellXfs.children.push(...all);
      setAttr(cellXfs, "count", "1");
    }
    const xf = structuredClone(all[styleId] ?? (all[0] as XmlElement));
    const use = (idName: string, apply: string, id: number) => {
      if (Number(attr(xf, idName) ?? 0) === id) return;
      setAttr(xf, idName, String(id));
      setAttr(xf, apply, "1");
    };
    /** Changes a copy of the font, fill or border that the style uses. */
    const part = (
      listName: string,
      name: string,
      idName: string,
      apply: string,
      edit: (el: XmlElement) => void,
    ) => {
      const list = this.section(sheet, listName);
      const current = childrenOf(list, name)[Number(attr(xf, idName) ?? 0)];
      const next = current ? structuredClone(current) : make(list, name);
      edit(next);
      if (current && signature(current) === signature(next)) return;
      use(idName, apply, this.indexIn(list, name, next));
    };

    if (change.numberFormat !== undefined)
      use(
        "numFmtId",
        "applyNumberFormat",
        this.formatId(sheet, change.numberFormat),
      );
    if (change.fill !== undefined && this.fill(styleId) !== change.fill) {
      const list = this.section(sheet, "fills");
      const fill = solidFill(list, argb(change.fill), false);
      use("fillId", "applyFill", this.indexIn(list, "fill", fill));
    }
    if (change.bold !== undefined)
      part("fonts", "font", "fontId", "applyFont", (font) => {
        const bold = child(font, "b");
        const on = bold !== undefined && attr(bold, "val") !== "0";
        if (on === change.bold) return;
        font.children = font.children.filter((n) => n !== bold);
        if (change.bold) font.children.unshift(make(font, "b"));
      });
    if (change.borderBottom !== undefined)
      part("borders", "border", "borderId", "applyBorder", (border) => {
        const old = child(border, "bottom");
        const on = old !== undefined && attr(old, "style") !== undefined;
        if (on === change.borderBottom) return;
        const bottom = ensureChild(border, "bottom", BORDER_ORDER);
        setAttr(bottom, "style", change.borderBottom ? "thin" : null);
        bottom.children = change.borderBottom
          ? [make(bottom, "color", { indexed: "64" })]
          : [];
      });
    const same = all[styleId];
    if (same && signature(same) === signature(xf)) return styleId;
    return this.indexIn(cellXfs, "xf", xf);
  }

  /** A differential style that fills with `hex`, for a colour rule; returns its id. */
  addFillDxf(hex: string): number {
    const list = this.section(this.sheet(), "dxfs");
    const fill = solidFill(list, argb(hex), true);
    return this.indexIn(list, "dxf", make(list, "dxf", {}, [fill]));
  }

  private themeColour(index: number): string | undefined {
    if (!this.theme) {
      this.theme = [...OFFICE_THEME];
      const path = this.parts.related(this.workbook, "theme")[0]?.path;
      const root = path ? this.parts.xml(path).root : undefined;
      const elements = root && child(root, "themeElements");
      const scheme = elements && child(elements, "clrScheme");
      (scheme ? childrenOf(scheme) : []).forEach((slot, i) => {
        const colour = childrenOf(slot)[0];
        const value =
          colour &&
          (localName(colour) === "sysClr"
            ? attr(colour, "lastClr")
            : attr(colour, "val"));
        if (value) (this.theme as string[])[i] = value;
      });
    }
    // Cells count light before dark: 0 is lt1 and 1 is dk1, 2 is lt2 and 3 is dk2.
    return this.theme[index < 4 ? index ^ 1 : index];
  }

  /** `#RRGGBB` of a colour element; null for none, automatic or white. */
  private colour(el: XmlElement | undefined): string | null {
    if (!el) return null;
    const theme = attr(el, "theme");
    const indexed = attr(el, "indexed");
    let hex = attr(el, "rgb")?.slice(-6);
    if (hex === undefined && theme !== undefined)
      hex = this.themeColour(Number(theme));
    if (hex === undefined && indexed !== undefined) {
      const colors = this.read("colors");
      const own = items(colors && child(colors, "indexedColors"), "rgbColor");
      const replaced = own[Number(indexed)];
      hex =
        (replaced && attr(replaced, "rgb")?.slice(-6)) ??
        INDEXED[Number(indexed)];
    }
    if (hex === undefined || !/^[0-9a-f]{6}$/i.test(hex)) return null;
    const tint = Number(attr(el, "tint") ?? 0);
    const out = (tint ? tinted(hex, tint) : hex).toUpperCase();
    return out === "FFFFFF" ? null : `#${out}`;
  }

  /** The colour of a cell with this style; null for none or white. */
  fill(styleId: number): string | null {
    const xf = this.xf(styleId);
    const id = Number((xf && attr(xf, "fillId")) ?? 0);
    const fill = items(this.read("fills"), "fill")[id];
    const pattern = fill && child(fill, "patternFill");
    const type = pattern && attr(pattern, "patternType");
    if (!pattern || type === undefined || type === "none") return null;
    return this.colour(child(pattern, "fgColor"));
  }

  dxfFill(id: number): string | null {
    const dxf = items(this.read("dxfs"), "dxf")[id];
    const fill = dxf && child(dxf, "fill");
    const pattern = fill && child(fill, "patternFill");
    if (!pattern || attr(pattern, "patternType") === "none") return null;
    return this.colour(child(pattern, "bgColor") ?? child(pattern, "fgColor"));
  }
}

/** The smallest stylesheet Excel takes, with its default font. */
export function defaultStyles(ns: string): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="${ns}">` +
    '<fonts count="1"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    "</styleSheet>"
  );
}
