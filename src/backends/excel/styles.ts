/** styles.xml: reading what a cell looks like and adding the looks the tracker writes. */
import { normalizeHex } from "@/tracker/categories";
import { isDateFormat } from "./number-format";
import {
  child,
  children,
  element,
  getAttr,
  prefixOf,
  removeChild,
  setAttr,
  type XElement,
} from "./xml";

const BUILTIN_FORMATS: Record<number, string> = {
  0: "General",
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  14: "m/d/yyyy",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "m/d/yyyy h:mm",
  37: "#,##0;(#,##0)",
  38: "#,##0;[Red](#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;[Red](#,##0.00)",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mmss.0",
  49: "@",
};

export const DATE_PATTERN = "yyyy-mm-dd";
const CONTAINERS = [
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

export interface LookChange {
  date?: boolean;
  bold?: boolean;
  /** #RRGGBB solid fill. */
  fill?: string;
  bottomBorder?: boolean;
}

const argb = (hex: string): string => `FF${hex.slice(1).toUpperCase()}`;

function tint(hex: string, amount: number): string {
  if (amount === 0) return hex;
  const n = parseInt(hex.slice(1), 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const max = Math.max(...rgb);
  const min = Math.min(...rgb);
  let l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const [r, g, b] = rgb as [number, number, number];
  const h =
    d === 0
      ? 0
      : max === r
        ? ((g - b) / d + 6) % 6
        : max === g
          ? (b - r) / d + 2
          : (r - g) / d + 4;
  l = amount < 0 ? l * (1 + amount) : l * (1 - amount) + amount;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const sector = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ][Math.floor(h) % 6] as number[];
  return (
    "#" +
    sector
      .map((v) =>
        Math.round((v + l - c / 2) * 255)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
      .toUpperCase()
  );
}

/** Theme colours in the order `theme="n"` counts them (dk/lt pairs swapped). */
export function themeColours(theme: XElement): string[] {
  const scheme = child(child(theme, "themeElements") ?? theme, "clrScheme");
  if (!scheme) return [];
  const list = scheme.children
    .filter((c): c is XElement => typeof c !== "string")
    .map((c) => {
      const colour = c.children.find(
        (v): v is XElement => typeof v !== "string",
      );
      const value =
        colour && (getAttr(colour, "lastClr") ?? getAttr(colour, "val"));
      return normalizeHex(`#${value ?? ""}`) ?? "#000000";
    });
  const [dk1, lt1, dk2, lt2, ...rest] = list as [
    string,
    string,
    string,
    string,
    ...string[],
  ];
  return [lt1, dk1, lt2, dk2, ...rest];
}

const INDEXED = [
  "000000",
  "FFFFFF",
  "FF0000",
  "00FF00",
  "0000FF",
  "FFFF00",
  "FF00FF",
  "00FFFF",
  "000000",
  "FFFFFF",
  "FF0000",
  "00FF00",
  "0000FF",
  "FFFF00",
  "FF00FF",
  "00FFFF",
  "800000",
  "008000",
  "000080",
  "808000",
  "800080",
  "008080",
  "C0C0C0",
  "808080",
  "9999FF",
  "993366",
  "FFFFCC",
  "CCFFFF",
  "660066",
  "FF8080",
  "0066CC",
  "CCCCFF",
  "000080",
  "FF00FF",
  "FFFF00",
  "00FFFF",
  "800080",
  "800000",
  "008080",
  "0000FF",
  "00CCFF",
  "CCFFFF",
  "CCFFCC",
  "FFFF99",
  "99CCFF",
  "FF99CC",
  "CC99FF",
  "FFCC99",
  "3366FF",
  "33CCCC",
  "99CC00",
  "FFCC00",
  "FF9900",
  "FF6600",
  "666699",
  "969696",
  "003366",
  "339966",
  "003300",
  "333300",
  "993300",
  "993366",
  "333399",
  "333333",
];

export class Styles {
  /** Set when a look was added, so the part is written. */
  changed = false;
  private readonly derived = new Map<string, number>();
  private readonly p: string;

  constructor(
    readonly root: XElement,
    private readonly theme: string[] = [],
  ) {
    this.p = prefixOf(root.name);
  }

  private list(name: string): XElement {
    let found = child(this.root, name);
    if (found) return found;
    found = element(this.p + name, { count: 0 });
    const order = CONTAINERS.indexOf(name);
    const before = this.root.children.findIndex(
      (c) =>
        typeof c !== "string" &&
        CONTAINERS.indexOf(c.name.slice(this.p.length)) > order,
    );
    this.root.children.splice(
      before < 0 ? this.root.children.length : before,
      0,
      found,
    );
    return found;
  }

  private items(container: string, item: string): XElement[] {
    const found = child(this.root, container);
    return found ? children(found, item) : [];
  }

  private push(container: string, item: XElement): number {
    const list = this.list(container);
    list.children.push(item);
    const count = list.children.filter((c) => typeof c !== "string").length;
    setAttr(list, "count", String(count));
    this.changed = true;
    return count - 1;
  }

  private xf(style: number): XElement | undefined {
    return this.items("cellXfs", "xf")[style];
  }

  private num(el: XElement | undefined, name: string): number {
    return Number((el && getAttr(el, name)) ?? 0) || 0;
  }

  formatOf(style: number): string {
    const id = this.num(this.xf(style), "numFmtId");
    const custom = this.items("numFmts", "numFmt").find(
      (f) => this.num(f, "numFmtId") === id,
    );
    return (
      (custom && getAttr(custom, "formatCode")) ??
      BUILTIN_FORMATS[id] ??
      "General"
    );
  }

  isDate(style: number): boolean {
    return isDateFormat(this.formatOf(style));
  }

  private colour(el: XElement | undefined): string | null {
    if (!el) return null;
    const rgb = getAttr(el, "rgb");
    if (rgb !== undefined) return normalizeHex(`#${rgb.slice(-6)}`);
    const theme = getAttr(el, "theme");
    if (theme !== undefined) {
      const base = this.theme[Number(theme)];
      return base ? tint(base, Number(getAttr(el, "tint") ?? 0)) : null;
    }
    const indexed = INDEXED[Number(getAttr(el, "indexed") ?? -1)];
    return indexed ? `#${indexed}` : null;
  }

  /** The solid fill of a `fill` element; null for none or white ("not coloured"). */
  private fillColour(fill: XElement | undefined, dxf: boolean): string | null {
    const pattern = fill && child(fill, "patternFill");
    if (!pattern) return null;
    const type = getAttr(pattern, "patternType");
    if (type !== "solid" && !(dxf && type === undefined)) return null;
    // A differential format paints with the background colour.
    const names = dxf ? ["bgColor", "fgColor"] : ["fgColor", "bgColor"];
    const hex =
      this.colour(child(pattern, names[0] as string)) ??
      this.colour(child(pattern, names[1] as string));
    return hex === "#FFFFFF" ? null : hex;
  }

  fillOf(style: number): string | null {
    const id = this.num(this.xf(style), "fillId");
    return this.fillColour(this.items("fills", "fill")[id], false);
  }

  private formatId(pattern: string): number {
    const formats = this.items("numFmts", "numFmt");
    const found = formats.find((f) => getAttr(f, "formatCode") === pattern);
    if (found) return this.num(found, "numFmtId");
    const id = formats.reduce(
      (n, f) => Math.max(n, this.num(f, "numFmtId") + 1),
      164,
    );
    this.push(
      "numFmts",
      element(`${this.p}numFmt`, { numFmtId: id, formatCode: pattern }),
    );
    return id;
  }

  private copy(el: XElement): XElement {
    return structuredClone(el);
  }

  /** A style like `style` with the changes applied; equal requests share one style. */
  derive(style: number, change: LookChange): number {
    const key = `${style}:${JSON.stringify(change)}`;
    const known = this.derived.get(key);
    if (known !== undefined) return known;
    const p = this.p;
    const xf = this.copy(this.xf(style) ?? element(`${p}xf`));
    if (change.date) {
      setAttr(xf, "numFmtId", String(this.formatId(DATE_PATTERN)));
      setAttr(xf, "applyNumberFormat", "1");
    }
    if (change.bold) {
      const base = this.items("fonts", "font")[this.num(xf, "fontId")];
      const font = this.copy(base ?? element(`${p}font`));
      if (!child(font, "b")) font.children.unshift(element(`${p}b`));
      setAttr(xf, "fontId", String(this.push("fonts", font)));
      setAttr(xf, "applyFont", "1");
    }
    if (change.fill !== undefined) {
      const fill = element(`${p}fill`, {}, [
        element(`${p}patternFill`, { patternType: "solid" }, [
          element(`${p}fgColor`, { rgb: argb(change.fill) }),
          element(`${p}bgColor`, { indexed: 64 }),
        ]),
      ]);
      setAttr(xf, "fillId", String(this.push("fills", fill)));
      setAttr(xf, "applyFill", "1");
    }
    if (change.bottomBorder) {
      const base = this.items("borders", "border")[this.num(xf, "borderId")];
      const border = this.copy(
        base ??
          element(`${p}border`, {}, [
            element(`${p}left`),
            element(`${p}right`),
            element(`${p}top`),
            element(`${p}bottom`),
            element(`${p}diagonal`),
          ]),
      );
      const bottom = child(border, "bottom");
      if (bottom) removeChild(border, bottom);
      const at = border.children.findIndex(
        (c) =>
          typeof c !== "string" &&
          /(diagonal|vertical|horizontal)$/.test(c.name),
      );
      border.children.splice(
        at < 0 ? border.children.length : at,
        0,
        element(`${p}bottom`, { style: "thin" }),
      );
      setAttr(xf, "borderId", String(this.push("borders", border)));
      setAttr(xf, "applyBorder", "1");
    }
    const index = this.push("cellXfs", xf);
    this.derived.set(key, index);
    return index;
  }

  /** The fill of differential format `id`. */
  dxfFill(id: number): string | null {
    const dxf = this.items("dxfs", "dxf")[id];
    return this.fillColour(dxf && child(dxf, "fill"), true);
  }

  /** The id of a differential format that only fills with `hex`. */
  dxf(hex: string): number {
    const items = this.items("dxfs", "dxf");
    const found = items.findIndex(
      (d, i) => d.children.length === 1 && this.dxfFill(i) === hex,
    );
    if (found >= 0) return found;
    const p = this.p;
    return this.push(
      "dxfs",
      element(`${p}dxf`, {}, [
        element(`${p}fill`, {}, [
          element(`${p}patternFill`, { patternType: "solid" }, [
            element(`${p}fgColor`, { rgb: argb(hex) }),
            element(`${p}bgColor`, { rgb: argb(hex) }),
          ]),
        ]),
      ]),
    );
  }
}

/** The smallest stylesheet Excel accepts, for a new file or one without styles. */
export function emptyStylesRoot(): XElement {
  const list = (name: string, items: XElement[]) =>
    element(name, { count: items.length }, items);
  const xf = () => ({ numFmtId: 0, fontId: 0, fillId: 0, borderId: 0 });
  return element(
    "styleSheet",
    { xmlns: "http://schemas.openxmlformats.org/spreadsheetml/2006/main" },
    [
      list("fonts", [
        element("font", {}, [
          element("sz", { val: 11 }),
          element("name", { val: "Calibri" }),
          element("family", { val: 2 }),
        ]),
      ]),
      list(
        "fills",
        ["none", "gray125"].map((patternType) =>
          element("fill", {}, [element("patternFill", { patternType })]),
        ),
      ),
      list("borders", [
        element("border", {}, [
          element("left"),
          element("right"),
          element("top"),
          element("bottom"),
          element("diagonal"),
        ]),
      ]),
      list("cellStyleXfs", [element("xf", xf())]),
      list("cellXfs", [element("xf", { ...xf(), xfId: 0 })]),
      list("cellStyles", [
        element("cellStyle", { name: "Normal", xfId: 0, builtinId: 0 }),
      ]),
    ],
  );
}
