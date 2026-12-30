/**
 * The shape of a line kept for Undo. The text comes back from storage, so nothing of it is used
 * before all of it has passed here (excel LLD §6).
 */
import { MAX_COL, MAX_ROW } from "../refs";
import {
  isSize,
  STYLE_ELEMENTS,
  type StyleDef,
  type StyleNode,
} from "./style-node";

export interface Run {
  t: string;
  font?: StyleNode;
}

export type Value =
  { t: "text"; runs: Run[] } | { t: "n" | "b" | "e" | "d"; v: string };

export interface LineCell {
  col: number;
  /** Index in `styles`. */
  style: number;
  value?: Value;
  /** `array`: for an array formula, how many columns behind the first it fills. */
  formula?: { text: string; array?: number };
}

export interface RowLook {
  ht?: string;
  customHeight?: string;
  hidden?: string;
  outlineLevel?: string;
  collapsed?: string;
  thickTop?: string;
  thickBot?: string;
  /** Index in `styles` of the row's own format. */
  style?: number;
}

export interface Span {
  left: number;
  right: number;
}

export interface Link extends Span {
  url?: string;
  location?: string;
  display?: string;
  tooltip?: string;
}

/** A note's box: where it stands, with rows counted from the note's own. */
export interface Box {
  anchor: number[];
  style: string;
  fill?: string;
  visible: boolean;
}

export interface Note {
  col: number;
  author: string;
  text: Run[];
  box?: Box;
}

export interface Person {
  id: string;
  displayName: string;
  userId?: string;
  providerId?: string;
}

export interface Comment {
  id: string;
  parent?: string;
  date?: string;
  done?: string;
  text: string;
  person: Person;
  mentions: { id: string; start: number; length: number; person: Person }[];
}

export interface Thread {
  col: number;
  comments: Comment[];
}

export interface Line {
  v: 1;
  row: number;
  styles: StyleDef[];
  look: RowLook;
  cells: LineCell[];
  merges: Span[];
  links: Link[];
  notes: Note[];
  threads: Thread[];
}

type Check = (x: unknown) => boolean;

/** Characters XML cannot hold, which only run text can carry, as escapes. */
const NOT_XML =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

const any: Check = (x) => typeof x === "string";
const str: Check = (x) => typeof x === "string" && !NOT_XML.test(x);
const match =
  (re: RegExp): Check =>
  (x) =>
    typeof x === "string" && re.test(x);
const int =
  (min: number, max: number): Check =>
  (x) =>
    Number.isInteger(x) && (x as number) >= min && (x as number) <= max;
const bool: Check = (x) => typeof x === "boolean";
const list =
  (of: Check, length?: number): Check =>
  (x) =>
    Array.isArray(x) &&
    (length === undefined || x.length === length) &&
    x.every(of);
const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
/** An object with these keys; one that ends in `?` may be missing. No other key is allowed. */
const shape = (keys: Record<string, Check>): Check => {
  const known = new Map(
    Object.entries(keys).map(([k, check]) => [
      k.replace("?", ""),
      { check, optional: k.endsWith("?") },
    ]),
  );
  return (x) =>
    isObject(x) &&
    Object.keys(x).every((k) => known.has(k)) &&
    [...known].every(([k, { check, optional }]) =>
      x[k] === undefined ? optional : check(x[k]),
    );
};

const node =
  (name: string, depth = 4): Check =>
  (x) =>
    isObject(x) &&
    x.n === name &&
    (name !== "sz" ||
      (isObject(x.a) && typeof x.a.val === "string" && isSize(x.a.val))) &&
    shape({
      n: str,
      "a?": (a) =>
        isObject(a) &&
        Object.entries(a).every(
          ([k, v]) => /^(?!xmlns$)[A-Za-z]+$/.test(k) && str(v),
        ),
      "c?": list(
        (c) =>
          depth > 0 &&
          isObject(c) &&
          STYLE_ELEMENTS.has(c.n as string) &&
          node(c.n as string, depth - 1)(c),
      ),
    })(x);

const col = int(1, MAX_COL);
const number = match(/^-?\d+(\.\d+)?([Ee][+-]?\d+)?$/);
const runs = list(shape({ t: any, "font?": node("rPr") }));

const VALUES = new Map<unknown, Check>([
  ["n", number],
  ["b", match(/^[01]$/)],
  ["e", str],
  ["d", str],
]);
const value: Check = (x) =>
  isObject(x) &&
  (x.t === "text"
    ? shape({ t: str, runs })(x)
    : shape({ t: str, v: VALUES.get(x.t) ?? (() => false) })(x));

const flag = match(/^(0|1|true|false)$/);

/** The row attributes that are kept, and their form; also what is read from a file. */
export const LOOK = {
  ht: number,
  customHeight: flag,
  hidden: flag,
  outlineLevel: match(/^[0-7]$/),
  collapsed: flag,
  thickTop: flag,
  thickBot: flag,
} as const;

const person = shape({
  id: str,
  displayName: str,
  "userId?": str,
  "providerId?": str,
});

const span = { left: col, right: col };

const line = shape({
  v: (x) => x === 1,
  row: int(1, MAX_ROW),
  styles: list(
    shape({
      num: (x) =>
        shape({ code: (c) => str(c) && c !== "" })(x) ||
        shape({ id: int(0, 163) })(x),
      font: node("font"),
      fill: node("fill"),
      border: node("border"),
      "alignment?": node("alignment"),
      "protection?": node("protection"),
      "quotePrefix?": bool,
    }),
  ),
  look: shape({
    ...Object.fromEntries(
      Object.entries(LOOK).map(([name, check]) => [`${name}?`, check]),
    ),
    "style?": int(0, Number.MAX_SAFE_INTEGER),
  }),
  cells: list(
    shape({
      col,
      style: int(0, Number.MAX_SAFE_INTEGER),
      "value?": value,
      "formula?": shape({ text: str, "array?": int(0, MAX_COL - 1) }),
    }),
  ),
  merges: list((x) => shape(span)(x) && (x as Span).left < (x as Span).right),
  links: list(
    (x) =>
      shape({
        ...span,
        "url?": str,
        "location?": str,
        "display?": str,
        "tooltip?": str,
      })(x) && (x as Span).left <= (x as Span).right,
  ),
  notes: list(
    shape({
      col,
      author: str,
      text: runs,
      "box?": shape({
        anchor: list(int(-MAX_ROW, MAX_ROW), 8),
        style: str,
        "fill?": str,
        visible: bool,
      }),
    }),
  ),
  threads: list(
    shape({
      col,
      comments: list(
        shape({
          id: str,
          "parent?": str,
          "date?": str,
          "done?": str,
          text: any,
          person,
          mentions: list(
            shape({
              id: str,
              start: int(0, 1e9),
              length: int(0, 1e9),
              person,
            }),
          ),
        }),
      ),
    }),
  ),
});

/** The line in `data`, or null when it is not one this version can write. */
export function readLine(data: string): Line | null {
  let x: unknown;
  try {
    x = JSON.parse(data);
  } catch {
    return null;
  }
  if (!line(x)) return null;
  const read = x as Line;
  const styles = [read.look.style, ...read.cells.map((c) => c.style)];
  if (styles.some((s) => s !== undefined && s >= read.styles.length))
    return null;
  if (read.cells.some((c) => c.col + (c.formula?.array ?? 0) > MAX_COL))
    return null;
  return new Set(read.cells.map((c) => c.col)).size === read.cells.length
    ? read
    : null;
}
