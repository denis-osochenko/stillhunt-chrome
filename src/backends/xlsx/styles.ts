/**
 * The workbook's styles part: reads a cell's fill and number format, and
 * finds or appends the few styles the tracker uses (date, header, category
 * fill, colour-rule dxf). Entries are only ever appended, so every existing
 * index keeps its meaning.
 */
import { TrackerError } from "@/errors";
import { colourOf, OFFICE_PALETTE, rgbHex } from "./palette";
import {
  attr,
  childElement,
  cloneElement,
  elementChildren,
  newElement,
  setAttr,
  signature,
  touch,
  insertBefore,
  appendChild,
  type XmlDoc,
  type XmlElement,
} from "./xml";

/** The child order of a styleSheet; a missing collection is inserted at its place. */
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

/** Built-in number formats that are dates or times. */
const BUILTIN_DATE_FORMATS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36,
  45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58,
]);

/** The format code the tracker gives its date cells (the one Google Sheets uses). */
export const DATE_FORMAT_CODE = "yyyy-mm-dd";

/** True when a number format shows a date (built-in ids and custom codes with year, month or day). */
export function isDateFormat(
  numFmtId: number,
  code: string | undefined,
): boolean {
  if (BUILTIN_DATE_FORMATS.has(numFmtId)) return true;
  if (code === undefined) return false;
  return /[ymd]/i.test(code.replace(/\[[^\]]*\]|"[^"]*"|\\./g, ""));
}

/** The ARGB value of a "#RRGGBB" (or bare "RRGGBB") colour. Any other text is refused: it would make an invalid colour in styles.xml. */
function argb(hex: string): string {
  if (!/^#?[0-9A-Fa-f]{6}$/.test(hex))
    throw new TrackerError(
      "SchemaInvalid",
      "contains a colour that is not #RRGGBB",
    );
  return `FF${hex.replace("#", "").toUpperCase()}`;
}

export class StyleSheet {
  private readonly root: XmlElement;

  /** `palette` is the workbook's theme colours (`themePalette`), used to read theme colours of fills. */
  constructor(
    readonly doc: XmlDoc,
    private readonly palette: readonly string[] = OFFICE_PALETTE,
  ) {
    this.root = doc.root;
  }

  /** The child collection `local`, created in order when the part has none. */
  private coll(local: string): XmlElement {
    const found = childElement(this.root, local);
    if (found !== undefined) return found;
    const el = newElement(local, { count: "0" });
    const rank = STYLE_ORDER.indexOf(local);
    let before: XmlElement | undefined;
    for (const c of elementChildren(this.root)) {
      const r = STYLE_ORDER.indexOf(c.name.replace(/^.*:/, ""));
      if (r > rank) {
        before = c;
        break;
      }
    }
    insertBefore(this.root, el, before);
    return el;
  }

  private items(local: string): XmlElement[] {
    return elementChildren(this.coll(local));
  }

  /** Index of an entry structurally equal to `el`; appended when there is none. */
  private findOrAdd(local: string, el: XmlElement): number {
    const coll = this.coll(local);
    const sig = signature(el);
    const items = elementChildren(coll);
    const at = items.findIndex((x) => signature(x) === sig);
    if (at !== -1) return at;
    appendChild(coll, el);
    setAttr(coll, "count", String(items.length + 1));
    return items.length;
  }

  private xfs(): XmlElement[] {
    return this.items("cellXfs");
  }

  /** The number format id of a cellXfs index (0 when unknown). */
  numFmtOf(style: number): number {
    const xf = this.xfs()[style];
    return Number(xf === undefined ? 0 : (attr(xf, "numFmtId") ?? 0));
  }

  /** True when a cell with this style shows a date. */
  isDateStyle(style: number): boolean {
    const id = this.numFmtOf(style);
    return isDateFormat(id, this.formatCode(id));
  }

  private formatCode(id: number): string | undefined {
    const fmt = this.items("numFmts").find(
      (f) => attr(f, "numFmtId") === String(id),
    );
    return fmt === undefined ? undefined : attr(fmt, "formatCode");
  }

  /** "#RRGGBB" of a cell style's solid fill (an rgb, theme or indexed colour), or undefined when it has none. */
  fillHex(style: number): string | undefined {
    const xf = this.xfs()[style];
    if (xf === undefined) return undefined;
    const fills = this.items("fills");
    const fill = fills[Number(attr(xf, "fillId") ?? 0)];
    const pattern =
      fill === undefined ? undefined : childElement(fill, "patternFill");
    if (pattern === undefined) return undefined;
    const type = attr(pattern, "patternType");
    if (type !== undefined && type !== "solid") return undefined;
    const color = childElement(pattern, "fgColor");
    const hex = color === undefined ? undefined : colourOf(color, this.palette);
    return hex === undefined ? undefined : `#${hex}`;
  }

  private numFmtId(code: string): number {
    const fmts = this.items("numFmts");
    const found = fmts.find((f) => attr(f, "formatCode") === code);
    if (found !== undefined) return Number(attr(found, "numFmtId"));
    const ids = fmts.map((f) => Number(attr(f, "numFmtId") ?? 0));
    const id = Math.max(163, ...ids) + 1;
    this.findOrAdd(
      "numFmts",
      newElement("numFmt", { numFmtId: String(id), formatCode: code }),
    );
    return id;
  }

  /**
   * A cellXfs index showing a date as DATE_FORMAT_CODE: `base` with only its number format replaced, so its fill,
   * font, border and alignment stay.
   */
  dateStyle(base = 0): number {
    const src = this.xfs()[base];
    const xf =
      src === undefined
        ? newElement("xf", {
            numFmtId: "0",
            fontId: "0",
            fillId: "0",
            borderId: "0",
            xfId: "0",
          })
        : cloneElement(src);
    setAttr(xf, "numFmtId", String(this.numFmtId(DATE_FORMAT_CODE)));
    setAttr(xf, "applyNumberFormat", "1");
    touch(xf);
    return this.findOrAdd("cellXfs", xf);
  }

  /** A bold, grey, bottom-ruled style for header cells (the Google Sheets header). */
  headerStyle(): number {
    const font = this.findOrAdd(
      "fonts",
      newElement("font", {}, [newElement("b")]),
    );
    const fill = this.findOrAdd(
      "fills",
      newElement("fill", {}, [
        newElement("patternFill", { patternType: "solid" }, [
          newElement("fgColor", { rgb: "FFF1F3F4" }),
          newElement("bgColor", { indexed: "64" }),
        ]),
      ]),
    );
    const border = this.findOrAdd(
      "borders",
      newElement("border", {}, [
        newElement("left"),
        newElement("right"),
        newElement("top"),
        newElement("bottom", { style: "thin" }, [
          newElement("color", { indexed: "64" }),
        ]),
        newElement("diagonal"),
      ]),
    );
    return this.findOrAdd(
      "cellXfs",
      newElement("xf", {
        numFmtId: "0",
        fontId: String(font),
        fillId: String(fill),
        borderId: String(border),
        xfId: "0",
        applyFont: "1",
        applyFill: "1",
        applyBorder: "1",
      }),
    );
  }

  /** `base` with its solid fill replaced by `hex` (no fill when undefined); the same index when nothing changes. */
  fillStyle(base: number, hex: string | undefined): number {
    const src = this.xfs()[base];
    const xf =
      src === undefined
        ? newElement("xf", {
            numFmtId: "0",
            fontId: "0",
            borderId: "0",
            xfId: "0",
          })
        : cloneElement(src);
    let fillId = 0;
    if (hex !== undefined) {
      fillId = this.findOrAdd(
        "fills",
        newElement("fill", {}, [
          newElement("patternFill", { patternType: "solid" }, [
            newElement("fgColor", { rgb: argb(hex) }),
            newElement("bgColor", { indexed: "64" }),
          ]),
        ]),
      );
    }
    setAttr(xf, "fillId", String(fillId));
    if (hex !== undefined) setAttr(xf, "applyFill", "1");
    touch(xf);
    return this.findOrAdd("cellXfs", xf);
  }

  /** A colour-rule dxf: the cell fill `hex`. */
  dxf(hex: string): number {
    const rgb = argb(hex);
    return this.findOrAdd(
      "dxfs",
      newElement("dxf", {}, [
        newElement("fill", {}, [
          newElement("patternFill", { patternType: "solid" }, [
            newElement("fgColor", { rgb }),
            newElement("bgColor", { rgb }),
          ]),
        ]),
      ]),
    );
  }

  /** The fill colour (six hex digits, uppercase) of a colour-rule dxf, or undefined. */
  dxfHex(id: number): string | undefined {
    const dxf = this.items("dxfs")[id];
    const fill = dxf === undefined ? undefined : childElement(dxf, "fill");
    const pattern =
      fill === undefined ? undefined : childElement(fill, "patternFill");
    if (pattern === undefined) return undefined;
    const color =
      childElement(pattern, "bgColor") ?? childElement(pattern, "fgColor");
    return rgbHex(color === undefined ? undefined : attr(color, "rgb"));
  }
}
