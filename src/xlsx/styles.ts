/** The workbook's styles, extended only by appending (excel LLD §4.4). */
import { resolveColour } from "./colour";
import { BUILTIN_FORMATS } from "./num-format";
import {
  attr,
  child,
  cloneElement,
  createElement,
  elements,
  ensureChild,
  parseXml,
  removeAttr,
  setAttr,
  type XmlDocument,
  type XmlElement,
} from "./xml";

export const STYLESHEET_ORDER = [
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

type List = "numFmts" | "fonts" | "fills" | "borders" | "cellXfs" | "dxfs";

/** Markup of an element for comparing two, ignoring the whitespace between tags. */
function shape(el: XmlElement): string {
  const attrs = el.attrs
    .map((a) => `${a.name}=${a.raw}`)
    .sort()
    .join(" ");
  return `<${el.local} ${attrs}>${elements(el).map(shape).join("")}</>`;
}

export class Styles {
  constructor(
    readonly doc: XmlDocument,
    readonly theme: readonly string[],
  ) {}

  private list(name: List): XmlElement {
    return ensureChild(this.doc.root, name, STYLESHEET_ORDER);
  }

  items(name: List): XmlElement[] {
    const list = child(this.doc.root, name);
    return list ? elements(list) : [];
  }

  /** The index of an element of the same shape, appending `made` when there is none. */
  private intern(name: List, made: XmlElement): number {
    const list = this.list(name);
    const items = elements(list);
    const wanted = shape(made);
    const found = items.findIndex((el) => shape(el) === wanted);
    if (found >= 0) return found;
    list.children.push(made);
    setAttr(list, "count", String(items.length + 1));
    return items.length;
  }

  /** An element from markup, named and namespaced as the list's children are. */
  private make(list: List, xml: string): XmlElement {
    const owner = this.list(list);
    const adopt = (el: XmlElement): XmlElement =>
      createElement(
        owner,
        el.local,
        Object.fromEntries(
          el.attrs.map((a) => [a.name, attr(el, a.name) ?? ""]),
        ),
        elements(el).map(adopt),
      );
    return adopt(parseXml(xml).root);
  }

  private xf(style: number): XmlElement {
    const items = this.items("cellXfs");
    const found = items[style] ?? items[0];
    if (found !== undefined) return found;
    const made = this.make(
      "cellXfs",
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>',
    );
    this.intern("cellXfs", made);
    return made;
  }

  /** A copy of a cell style with some of its properties replaced. */
  private derive(
    style: number,
    change: Record<string, number>,
    apply: string[],
  ): number {
    const made = cloneElement(this.xf(style));
    for (const [name, value] of Object.entries(change))
      setAttr(made, name, String(value));
    for (const name of apply) setAttr(made, name, "1");
    return this.intern("cellXfs", made);
  }

  formatCode(style: number): string {
    const id = Number(attr(this.xf(style), "numFmtId") ?? 0);
    const custom = this.items("numFmts").find(
      (el) => Number(attr(el, "numFmtId")) === id,
    );
    return (
      (custom && attr(custom, "formatCode")) ?? BUILTIN_FORMATS[id] ?? "General"
    );
  }

  private numFmtId(code: string): number {
    const builtin = Object.entries(BUILTIN_FORMATS).find(([, c]) => c === code);
    if (builtin) return Number(builtin[0]);
    const items = this.items("numFmts");
    const found = items.find((el) => attr(el, "formatCode") === code);
    if (found) return Number(attr(found, "numFmtId"));
    const id =
      Math.max(163, ...items.map((el) => Number(attr(el, "numFmtId")))) + 1;
    const list = this.list("numFmts");
    list.children.push(
      createElement(list, "numFmt", { numFmtId: id, formatCode: code }),
    );
    setAttr(list, "count", String(items.length + 1));
    return id;
  }

  withNumberFormat(style: number, code: string): number {
    return this.derive(style, { numFmtId: this.numFmtId(code) }, [
      "applyNumberFormat",
    ]);
  }

  private solidFill(hex: string): number {
    const rgb = `FF${hex.slice(1).toUpperCase()}`;
    return this.intern(
      "fills",
      this.make(
        "fills",
        `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`,
      ),
    );
  }

  withFill(style: number, hex: string): number {
    return this.derive(style, { fillId: this.solidFill(hex) }, ["applyFill"]);
  }

  /** Bold, grey fill and a solid bottom border: the tracker's header. */
  headerStyle(style: number, fill: string): number {
    const fontId = Number(attr(this.xf(style), "fontId") ?? 0);
    const base = this.items("fonts")[fontId];
    const bold = base
      ? cloneElement(base)
      : this.make("fonts", '<font><sz val="11"/><name val="Calibri"/></font>');
    if (!child(bold, "b")) bold.children.unshift(createElement(bold, "b"));
    const border = this.make(
      "borders",
      '<border><left/><right/><top/><bottom style="thin"><color rgb="FF000000"/></bottom><diagonal/></border>',
    );
    return this.derive(
      style,
      {
        fontId: this.intern("fonts", bold),
        fillId: this.solidFill(fill),
        borderId: this.intern("borders", border),
      },
      ["applyFont", "applyFill", "applyBorder"],
    );
  }

  /** `#RRGGBB` of the cell style's solid fill; white and no fill read as null. */
  fillColour(style: number): string | null {
    const fill =
      this.items("fills")[Number(attr(this.xf(style), "fillId") ?? 0)];
    const pattern = child(fill, "patternFill");
    if (pattern === undefined || attr(pattern, "patternType") !== "solid")
      return null;
    const hex = resolveColour(child(pattern, "fgColor"), this.theme);
    return hex === "#FFFFFF" ? null : hex;
  }

  /** A differential format with a solid fill, for a conditional format. */
  fillDxf(hex: string): number {
    const rgb = `FF${hex.slice(1).toUpperCase()}`;
    return this.intern(
      "dxfs",
      this.make(
        "dxfs",
        `<dxf><fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor rgb="${rgb}"/></patternFill></fill></dxf>`,
      ),
    );
  }

  /** Drops the style of a cell that asks for none. */
  static apply(cell: XmlElement, style: number): void {
    if (style === 0) removeAttr(cell, "s");
    else setAttr(cell, "s", String(style));
  }
}
