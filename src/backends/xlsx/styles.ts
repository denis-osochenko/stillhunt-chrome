// The workbook's cell styles. A style index is never changed, only new ones are added, because any cell may use it.
import { colorHex, customPalette, themeColors } from "./colors";
import { builtinFormat, isDateFormat } from "./num-format";
import type { XlsxPackage } from "./package";
import { MAIN_NS, REL_BASE, XML_HEAD } from "./shared-strings";
import {
  attr,
  child,
  childrenOf,
  isElement,
  localName,
  make,
  parseXml,
  setAttr,
  type XmlDocument,
  type XmlElement,
} from "./xml";
import { ensureChild, STYLES_ORDER } from "./xml-order";

export const DATE_FORMAT = "yyyy-mm-dd";
const HEADER_FILL = "F1F3F4";
const PART = "/xl/styles.xml";
const CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml";
/** Ids below this are Excel's own. */
const FIRST_CUSTOM_FORMAT = 164;

const EMPTY = `${XML_HEAD}<styleSheet xmlns="${MAIN_NS}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/></styleSheet>`;

export class Styles {
  private readonly part: string;
  /** Styles for a file that has none; they join it with the first new style. */
  private missing: XmlDocument | null;
  private readonly root: XmlElement;
  private readonly xfs: XmlElement;
  private readonly formats = new Map<number, string>();
  private readonly derived = new Map<string, number>();
  private readonly dates = new Map<number, boolean>();
  private readonly theme: string[];
  private readonly palette: string[];

  constructor(
    private readonly pkg: XlsxPackage,
    private readonly workbookPart: string,
  ) {
    const part = pkg.rels(workbookPart).find((r) => r.type === "styles");
    const doc = part && pkg.xml(part.target);
    this.part = doc ? part.target : PART;
    this.missing = doc ? null : parseXml(EMPTY);
    this.root = (doc ?? (this.missing as XmlDocument)).root;
    this.xfs = ensureChild(this.root, "cellXfs", STYLES_ORDER);
    const numFmts = child(this.root, "numFmts");
    if (numFmts)
      for (const f of childrenOf(numFmts, "numFmt"))
        this.formats.set(
          Number(attr(f, "numFmtId")),
          attr(f, "formatCode") ?? "General",
        );
    this.theme = themeColors(pkg, workbookPart);
    this.palette = customPalette(this.root);
  }

  private xf(style: number): XmlElement | undefined {
    return childrenOf(this.xfs, "xf")[style];
  }

  formatCode(style: number): string {
    const xf = this.xf(style);
    const id = Number((xf && attr(xf, "numFmtId")) ?? "0");
    return this.formats.get(id) ?? builtinFormat(id);
  }

  isDate(style: number): boolean {
    let known = this.dates.get(style);
    if (known === undefined) {
      known = isDateFormat(this.formatCode(style));
      this.dates.set(style, known);
    }
    return known;
  }

  /** "#RRGGBB" of a solid fill; null for no fill. */
  fill(style: number): string | null {
    const xf = this.xf(style);
    const fills = child(this.root, "fills");
    if (!xf || !fills) return null;
    const fill = childrenOf(fills, "fill")[Number(attr(xf, "fillId") ?? "0")];
    const pattern = fill && child(fill, "patternFill");
    if (!pattern || attr(pattern, "patternType") !== "solid") return null;
    const hex = colorHex(child(pattern, "fgColor"), this.theme, this.palette);
    return hex === null ? null : `#${hex}`;
  }

  /** Appends to a counted list such as `fonts`; returns the new item's index. */
  private append(listName: string, item: XmlElement): number {
    const list = ensureChild(this.root, listName, STYLES_ORDER);
    list.children.push(item);
    const count = childrenOf(list, item.name.replace(/^.*:/, "")).length;
    setAttr(list, "count", String(count));
    if (this.missing) {
      this.pkg.put(this.part, this.missing, CONTENT_TYPE);
      this.pkg.addRel(this.workbookPart, `${REL_BASE}styles`, this.part);
      this.missing = null;
    }
    this.pkg.touch(this.part);
    return count - 1;
  }

  /** `style` with some attributes changed, everything else as it was; the same request gives the same index. */
  private derive(
    key: string,
    style: number,
    attrs: () => Record<string, string>,
  ): number {
    const known = this.derived.get(`${key}|${style}`);
    if (known !== undefined) return known;
    const from = this.xf(style) ?? this.xf(0);
    const xf = make(this.root, "xf", {
      numFmtId: "0",
      fontId: "0",
      fillId: "0",
      borderId: "0",
      xfId: "0",
    });
    if (from) {
      xf.attrs = from.attrs.map((a) => ({ ...a }));
      xf.children = structuredClone(from.children);
    }
    for (const [name, value] of Object.entries(attrs()))
      setAttr(xf, name, value);
    const index = this.append("cellXfs", xf);
    this.derived.set(`${key}|${style}`, index);
    return index;
  }

  private formatId(code: string): number {
    for (const [id, known] of this.formats) if (known === code) return id;
    const id = Math.max(FIRST_CUSTOM_FORMAT - 1, ...this.formats.keys()) + 1;
    this.append(
      "numFmts",
      make(this.root, "numFmt", { numFmtId: String(id), formatCode: code }),
    );
    this.formats.set(id, code);
    return id;
  }

  /** `style`, showing dates: unchanged when it already does. */
  asDate(style: number): number {
    if (this.isDate(style)) return style;
    return this.derive("date", style, () => ({
      numFmtId: String(this.formatId(DATE_FORMAT)),
      applyNumberFormat: "1",
    }));
  }

  /** `style`, showing line breaks inside the cell. */
  asWrapped(style: number): number {
    const index = this.derive("wrap", style, () => ({ applyAlignment: "1" }));
    const xf = this.xf(index) as XmlElement;
    const alignment = child(xf, "alignment");
    if (alignment) setAttr(alignment, "wrapText", "1");
    else xf.children.unshift(make(xf, "alignment", { wrapText: "1" }));
    return index;
  }

  private solidFill(hex: string): number {
    const root = this.root;
    return this.append(
      "fills",
      make(root, "fill", {}, [
        make(root, "patternFill", { patternType: "solid" }, [
          make(root, "fgColor", { rgb: `FF${hex}` }),
          make(root, "bgColor", { indexed: "64" }),
        ]),
      ]),
    );
  }

  /** `style` filled with "#RRGGBB". */
  asFilled(style: number, hex: string): number {
    if (this.fill(style) === hex.toUpperCase()) return style;
    return this.derive(`fill ${hex}`, style, () => ({
      fillId: String(this.solidFill(hex.slice(1).toUpperCase())),
      applyFill: "1",
    }));
  }

  /** Our header row: bold, light grey, a line below (as in Google Sheets). */
  header(): number {
    const root = this.root;
    return this.derive("header", 0, () => {
      const fonts = child(root, "fonts");
      const base = fonts && childrenOf(fonts, "font")[0];
      const font = base ? structuredClone(base) : make(root, "font");
      font.children = [
        make(root, "b"),
        ...font.children.filter(
          (n) => !isElement(n) || localName(n.name) !== "b",
        ),
      ];
      const line = make(root, "bottom", { style: "thin" }, [
        make(root, "color", { rgb: "FF000000" }),
      ]);
      const sides = ["left", "right", "top"].map((s) => make(root, s));
      return {
        fontId: String(this.append("fonts", font)),
        fillId: String(this.solidFill(HEADER_FILL)),
        borderId: String(
          this.append(
            "borders",
            make(root, "border", {}, [...sides, line, make(root, "diagonal")]),
          ),
        ),
        applyFont: "1",
        applyFill: "1",
        applyBorder: "1",
      };
    });
  }

  /** The `dxfId` of a rule that fills with "#RRGGBB". */
  ruleFill(hex: string): number {
    const root = this.root;
    const wanted = hex.slice(1).toUpperCase();
    const dxfs = child(root, "dxfs");
    const known = dxfs
      ? childrenOf(dxfs, "dxf").findIndex(
          (d) => d.children.length === 1 && this.ruleColor(d) === wanted,
        )
      : -1;
    if (known !== -1) return known;
    return this.append(
      "dxfs",
      make(root, "dxf", {}, [
        make(root, "fill", {}, [
          make(root, "patternFill", { patternType: "solid" }, [
            make(root, "fgColor", { rgb: `FF${wanted}` }),
            make(root, "bgColor", { rgb: `FF${wanted}` }),
          ]),
        ]),
      ]),
    );
  }

  private ruleColor(dxf: XmlElement): string | null {
    const fill = child(dxf, "fill");
    const pattern = fill && child(fill, "patternFill");
    return pattern
      ? colorHex(child(pattern, "bgColor"), this.theme, this.palette)
      : null;
  }

  /** The fill of rule style `dxfId` as "#RRGGBB". */
  ruleFillOf(dxfId: number): string | null {
    const dxfs = child(this.root, "dxfs");
    const dxf = dxfs && childrenOf(dxfs, "dxf")[dxfId];
    const hex = dxf ? this.ruleColor(dxf) : null;
    return hex === null ? null : `#${hex}`;
  }
}
