/**
 * The cell formats of a workbook: reads what a style index means, and adds the
 * few formats we write (excel HLD §4). Items are added only when no equal one
 * exists, and each collection's `count` is kept right.
 */
import type { Package } from "../container/package";
import {
  attr,
  child as childOf,
  childrenOf,
  element,
  prefixOf,
  serializeXml,
  setAttr,
  type XmlElement,
} from "../container/xml";
import { builtinFormat, isDateFormat } from "../format/number-format";
import { colorHex, themeColors } from "./fill-colors";
import { ensureIn } from "./sheet";

const STYLE_ORDER = [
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
/** The child name of each collection that holds items. */
const ITEM: Record<string, string> = {
  numFmts: "numFmt",
  fonts: "font",
  fills: "fill",
  borders: "border",
  cellXfs: "xf",
  dxfs: "dxf",
};
const STYLES_CT =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml";
const STYLES_REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles";
const DATE_CODE = "yyyy-mm-dd";
const WHITE = "#FFFFFF";

/** A styles part with one font, two fills, one border and one cell format. */
const MINIMAL_STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  "</styleSheet>";

function lastSegment(type: string): string {
  return type.slice(type.lastIndexOf("/") + 1);
}

function dirOf(name: string): string {
  return name.slice(0, name.lastIndexOf("/") + 1);
}

/** A whole number from an attribute, or undefined. */
function intAttr(el: XmlElement | undefined, name: string): number | undefined {
  const v = el ? attr(el, name) : undefined;
  return v !== undefined && /^\d+$/.test(v) ? Number(v) : undefined;
}

/** The text that identifies an element, so an equal one can be found. */
function keyOf(el: XmlElement): string {
  return serializeXml({ before: "", root: el, after: "" });
}

function cloneEl(el: XmlElement): XmlElement {
  return {
    name: el.name,
    attrs: el.attrs.map(([n, v]) => [n, v]),
    children: el.children.map((c) => (typeof c === "string" ? c : cloneEl(c))),
  };
}

/** The 8-digit ARGB form of a "#RRGGBB" colour. */
function argb(hex: string): string {
  if (!/^#?[0-9A-Fa-f]{6}$/.test(hex))
    throw new RangeError(`not a colour: ${hex}`);
  return "FF" + hex.replace("#", "").toUpperCase();
}

export class Styles {
  private readonly pkg: Package;
  /** The styles part's name. */
  private readonly part: string;
  private readonly theme: string[];

  /** Finds the styles part of the workbook, or adds a minimal one (excel HLD §4). */
  constructor(pkg: Package, workbookPart: string) {
    this.pkg = pkg;
    const rels = pkg.rels(workbookPart);
    const styles = rels.find(
      (r) => !r.external && lastSegment(r.type) === "styles",
    );
    if (styles) {
      this.part = styles.target;
    } else {
      // A styles part the workbook does not relate to keeps its name; ours takes a free one.
      let name = dirOf(workbookPart) + "styles.xml";
      for (let n = 1; pkg.has(name); n++)
        name = `${dirOf(workbookPart)}styles${n}.xml`;
      this.part = name;
      pkg.add(this.part, STYLES_CT, MINIMAL_STYLES);
      pkg.addRel(workbookPart, STYLES_REL, this.part);
    }
    const theme = rels.find(
      (r) => !r.external && lastSegment(r.type) === "theme",
    );
    this.theme = themeColors(
      theme && pkg.has(theme.target) ? pkg.xml(theme.target).root : undefined,
    );
  }

  private get root(): XmlElement {
    return this.pkg.xml(this.part).root;
  }

  private items(collection: string): XmlElement[] {
    const coll = childOf(this.root, collection);
    return coll ? childrenOf(coll, ITEM[collection] ?? "") : [];
  }

  private xfAt(style: number): XmlElement | undefined {
    return this.items("cellXfs")[style];
  }

  /** The format code of a style, General when the style or its format is unknown. */
  formatCode(style: number): string {
    const id = intAttr(this.xfAt(style), "numFmtId") ?? 0;
    if (id < 164) return builtinFormat(id);
    const fmt = this.items("numFmts").find(
      (n) => intAttr(n, "numFmtId") === id,
    );
    return fmt ? (attr(fmt, "formatCode") ?? "General") : "General";
  }

  /** The background colour of a solid fill as "#RRGGBB"; no fill, a pattern and white are null. */
  fillHex(style: number): string | null {
    const fill = this.items("fills")[intAttr(this.xfAt(style), "fillId") ?? 0];
    const pattern = fill ? childOf(fill, "patternFill") : undefined;
    if (!pattern || attr(pattern, "patternType") !== "solid") return null;
    const hex = colorHex(childOf(pattern, "fgColor"), this.theme);
    return hex === WHITE ? null : hex;
  }

  /** The same style when its format shows dates; else a copy that shows yyyy-mm-dd. */
  withDateFormat(style: number): number {
    if (isDateFormat(this.formatCode(style))) return style;
    const id = this.numFmtId(DATE_CODE);
    return this.derive(style, (xf) => {
      setAttr(xf, "numFmtId", String(id));
      setAttr(xf, "applyNumberFormat", "1");
    });
  }

  /** A copy of the style with a solid fill of `hex`. */
  withFill(style: number, hex: string): number {
    const fillId = this.fillIndex(hex);
    return this.derive(style, (xf) => {
      setAttr(xf, "fillId", String(fillId));
      setAttr(xf, "applyFill", "1");
    });
  }

  /** Bold, on the light grey fill, with a thin bottom border. */
  header(): number {
    const fontBase =
      this.items("fonts")[0] ??
      this.el("font", {}, [
        this.el("sz", { val: "11" }),
        this.el("name", { val: "Calibri" }),
      ]);
    const font = cloneEl(fontBase);
    if (!childOf(font, "b")) font.children.unshift(this.el("b"));
    const fontId = this.addItem("fonts", font);
    const fillId = this.fillIndex("#F1F3F4");
    const borderId = this.addItem(
      "borders",
      this.el("border", {}, [
        this.el("left"),
        this.el("right"),
        this.el("top"),
        this.el("bottom", { style: "thin" }, [
          this.el("color", { indexed: "64" }),
        ]),
        this.el("diagonal"),
      ]),
    );
    return this.derive(0, (xf) => {
      setAttr(xf, "fontId", String(fontId));
      setAttr(xf, "fillId", String(fillId));
      setAttr(xf, "borderId", String(borderId));
      setAttr(xf, "applyFont", "1");
      setAttr(xf, "applyFill", "1");
      setAttr(xf, "applyBorder", "1");
    });
  }

  /** A differential style (for a colour rule) with a solid fill of `hex`; an equal one is reused. */
  dxf(hex: string): number {
    const rgb = argb(hex);
    return this.addItem(
      "dxfs",
      this.el("dxf", {}, [
        this.el("fill", {}, [
          this.el("patternFill", { patternType: "solid" }, [
            this.el("fgColor", { rgb }),
            this.el("bgColor", { rgb }),
          ]),
        ]),
      ]),
    );
  }

  private el(
    local: string,
    attrs: Record<string, string> = {},
    children: XmlElement["children"] = [],
  ): XmlElement {
    return element(prefixOf(this.root.name) + local, attrs, children);
  }

  /** The index of a solid fill of `hex`, added when no equal fill exists. */
  private fillIndex(hex: string): number {
    return this.addItem(
      "fills",
      this.el("fill", {}, [
        this.el("patternFill", { patternType: "solid" }, [
          this.el("fgColor", { rgb: argb(hex) }),
          this.el("bgColor", { indexed: "64" }),
        ]),
      ]),
    );
  }

  /** The id of a custom number format with this code, added when there is none. */
  private numFmtId(code: string): number {
    const found = this.items("numFmts").find(
      (n) => attr(n, "formatCode") === code,
    );
    if (found) return intAttr(found, "numFmtId") ?? 0;
    const used = this.items("numFmts").map((n) => intAttr(n, "numFmtId") ?? 0);
    const id = Math.max(163, ...used) + 1;
    this.addItem(
      "numFmts",
      this.el("numFmt", { numFmtId: String(id), formatCode: code }),
    );
    return id;
  }

  /** A copy of a cell format, changed by `change`; an equal format is reused. */
  private derive(style: number, change: (xf: XmlElement) => void): number {
    const base = this.xfAt(style);
    const copy = base
      ? cloneEl(base)
      : this.el("xf", {
          numFmtId: "0",
          fontId: "0",
          fillId: "0",
          borderId: "0",
          xfId: "0",
        });
    change(copy);
    return this.addItem("cellXfs", copy);
  }

  /**
   * A collection the part lacks items in starts with the default items, so that
   * index 0 is the general format and no added item takes it (excel HLD §4).
   */
  private fillDefaults(coll: XmlElement, collection: string): void {
    const defaults = this.defaultItems(collection);
    if (defaults.length === 0) return;
    coll.children.push(...defaults);
    setAttr(coll, "count", String(defaults.length));
    this.pkg.touch(this.part);
  }

  private defaultItems(collection: string): XmlElement[] {
    switch (collection) {
      case "fonts":
        return [
          this.el("font", {}, [
            this.el("sz", { val: "11" }),
            this.el("name", { val: "Calibri" }),
          ]),
        ];
      case "fills":
        return [
          this.el("fill", {}, [
            this.el("patternFill", { patternType: "none" }),
          ]),
          this.el("fill", {}, [
            this.el("patternFill", { patternType: "gray125" }),
          ]),
        ];
      case "borders":
        return [
          this.el("border", {}, [
            this.el("left"),
            this.el("right"),
            this.el("top"),
            this.el("bottom"),
            this.el("diagonal"),
          ]),
        ];
      case "cellStyleXfs":
        return [
          this.el("xf", {
            numFmtId: "0",
            fontId: "0",
            fillId: "0",
            borderId: "0",
          }),
        ];
      case "cellXfs":
        return [
          this.el("xf", {
            numFmtId: "0",
            fontId: "0",
            fillId: "0",
            borderId: "0",
            xfId: "0",
          }),
        ];
      default:
        return [];
    }
  }

  /**
   * Adds an item to a collection unless an equal one is there; returns its
   * index among the items. The collection's `count` follows the items.
   */
  private addItem(collection: string, el: XmlElement): number {
    const coll = ensureIn(this.root, STYLE_ORDER, collection);
    if (this.items(collection).length === 0)
      this.fillDefaults(coll, collection);
    const key = keyOf(el);
    const items = this.items(collection);
    const same = items.findIndex((i) => keyOf(i) === key);
    if (same >= 0) return same;
    coll.children.push(el);
    setAttr(coll, "count", String(items.length + 1));
    this.pkg.touch(this.part);
    return items.length;
  }
}
