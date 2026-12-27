/** The text Excel shows for a number, given the cell's number format code (English locale). */
import { MONTHS_SHORT } from "@/tracker/dates";

const BUILTIN: Record<number, string> = {
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  12: "# ?/?",
  13: "# ??/??",
  14: "m/d/yyyy",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "m/d/yyyy h:mm",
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
const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );
const DAYS = "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(
  " ",
);
const DAY_S = 86_400;
/** 31 December 9999, the last day Excel knows. */
const MAX_DATE = 2_958_465;

/** The format code of a built-in number format id; "General" for an unknown id. */
export const builtinFormat = (id: number): string => BUILTIN[id] ?? "General";

type Token =
  | { k: "text"; s: string }
  | { k: "digit"; s: string }
  | { k: "dot" | "comma" | "percent" | "fraction" | "general" | "at" }
  | { k: "exponent"; plus: boolean }
  | { k: "ampm"; short: boolean }
  /** `total`: a bracketed unit that counts on past its usual end. */
  | { k: "time"; unit: string; n: number; total: boolean; minutes?: boolean };

interface Section {
  tokens: Token[];
  /** `[<=100]`: whether the section applies to a value. */
  test?: (v: number) => boolean;
}

const TESTS: Record<string, (v: number, n: number) => boolean> = {
  "<": (v, n) => v < n,
  "<=": (v, n) => v <= n,
  ">": (v, n) => v > n,
  ">=": (v, n) => v >= n,
  "=": (v, n) => v === n,
  "<>": (v, n) => v !== n,
};

/** In order: section end, quoted, escaped, padding, bracket, General, AM/PM, exponent, date letters, the rest. */
const PIECE =
  /(;)|"([^"]*)"?|\\([^]?)|(_[^]?)|\*[^]?|\[([^\]]*)\]?|(general)|(am\/pm|a\/p)|e([+-])|(y+|d+|m+|h+|s+)|([^])/giu;

function parse(code: string): Section[] {
  let section: Section = { tokens: [] };
  const sections = [section];
  for (const m of code.matchAll(PIECE)) {
    const [, end, quoted, escaped, pad, bracket, general, ampm, sign, unit] = m;
    const add = (t: Token): number => section.tokens.push(t);
    const other = m[10];
    if (end) sections.push((section = { tokens: [] }));
    else if (quoted !== undefined) add({ k: "text", s: quoted });
    else if (escaped !== undefined) add({ k: "text", s: escaped });
    else if (pad) add({ k: "text", s: " " });
    else if (bracket !== undefined) {
      const symbol = /^\$([^-]*)/.exec(bracket);
      const condition = /^([<>=]{1,2})\s*(-?[\d.]+)$/.exec(bracket);
      const test = condition && TESTS[condition[1] as string];
      if (/^(h+|m+|s+)$/i.test(bracket))
        add({
          k: "time",
          unit: (bracket[0] as string).toLowerCase(),
          n: bracket.length,
          total: true,
        });
      else if (symbol) add({ k: "text", s: symbol[1] as string });
      else if (test) section.test = (v) => test(v, Number(condition[2]));
    } else if (general) add({ k: "general" });
    else if (ampm) add({ k: "ampm", short: ampm.length === 3 });
    else if (sign) add({ k: "exponent", plus: sign === "+" });
    else if (unit)
      add({
        k: "time",
        unit: (unit[0] as string).toLowerCase(),
        n: unit.length,
        total: false,
      });
    else if (other !== undefined) {
      if (/[0#?]/.test(other)) add({ k: "digit", s: other });
      else if (other === ".") add({ k: "dot" });
      else if (other === ",") add({ k: "comma" });
      else if (other === "%") add({ k: "percent" });
      else if (other === "@") add({ k: "at" });
      else if (other === "/" && section.tokens.at(-1)?.k === "digit")
        add({ k: "fraction" });
      else add({ k: "text", s: other });
    }
  }
  return sections;
}

const isTime = (s: Section): boolean =>
  s.tokens.some((t) => t.k === "time" || t.k === "ampm");

/** True when the code shows a date or a time. "General" is false. */
export const isDateFormat = (code: string): boolean =>
  isTime(parse(code)[0] as Section);

/** Half away from zero, right for values such as 1.005 that binary cannot hold. */
function round(v: number, decimals: number): number {
  const s = String(v);
  if (s.includes("e")) return Number(v.toFixed(decimals));
  return Number(`${Math.round(Number(`${s}e${decimals}`))}e-${decimals}`);
}

/** The digits of a whole number in its placeholders, by placeholder; the first one takes what is left. */
function wholeDigits(
  places: string[],
  whole: string,
  group: boolean,
): string[] {
  const out = new Array<string>(places.length).fill("");
  let at = whole.length;
  let written = 0;
  for (let p = places.length - 1; p >= 0; p--) {
    const take = p === 0 ? Math.max(1, at) : 1;
    let s = "";
    for (let n = 0; n < take; n++) {
      const blank = { "0": "0", "?": " ", "#": "" }[places[p] as string] ?? "";
      const digit = at > 0 ? (whole[--at] as string) : blank;
      if (digit !== "" && digit !== " ") {
        s = digit + (group && written > 0 && written % 3 === 0 ? "," : "") + s;
        written++;
      } else s = digit + s;
    }
    out[p] = s;
  }
  return out;
}

function decimalDigits(places: string[], digits: string): string[] {
  const used = digits.replace(/0+$/, "").length;
  return places.map((p, i) =>
    p === "0" || i < used ? (digits[i] ?? "0") : p === "?" ? " " : "",
  );
}

/** A non-negative number in its section; null for what is not a plain decimal format. */
function numberText(value: number, tokens: readonly Token[]): string | null {
  const count = (k: Token["k"], from = 0, to = tokens.length): number =>
    tokens.slice(from, to).filter((t) => t.k === k).length;
  const lastDigit = tokens.findLastIndex((t) => t.k === "digit");
  if (count("fraction") > 0 || count("at") > 0) return null;
  const exponentAt = tokens.findIndex((t) => t.k === "exponent");
  const mantissaEnd = exponentAt < 0 ? tokens.length : exponentAt;
  const dotAt = tokens.findIndex((t, i) => t.k === "dot" && i < mantissaEnd);
  const wholeEnd = dotAt < 0 ? mantissaEnd : dotAt;
  const places = (from: number, to: number): string[] =>
    tokens.slice(from, to).flatMap((t) => (t.k === "digit" ? [t.s] : []));
  const whole = places(0, wholeEnd);
  const decimals = dotAt < 0 ? [] : places(dotAt, mantissaEnd);
  if (decimals.length > 30) return null;

  const isScale = (i: number): boolean =>
    i >
    Math.max(
      -1,
      ...tokens.flatMap((t, n) =>
        t.k === "digit" && n < mantissaEnd ? [n] : [],
      ),
    );
  const commas = tokens.flatMap((t, i) => (t.k === "comma" ? [i] : []));
  const scale = lastDigit < 0 ? 0 : commas.filter(isScale).length;
  const group = commas.some((i) => !isScale(i));
  let v = (value * 100 ** count("percent")) / 1000 ** scale;

  let exponent = 0;
  if (exponentAt >= 0) {
    const step = Math.max(1, whole.length);
    if (v > 0) exponent = Math.floor(Math.floor(Math.log10(v)) / step) * step;
    if (round(v / 10 ** exponent, decimals.length) >= 10 ** step)
      exponent += step;
    v /= 10 ** exponent;
  }
  v = round(v, decimals.length);
  if (!Number.isFinite(v) || v >= 1e21) return null;
  const [int = "0", fraction = ""] = v.toFixed(decimals.length).split(".");
  const text = {
    whole: wholeDigits(whole, int === "0" ? "" : int, group),
    decimals: decimalDigits(decimals, fraction),
    exponent: wholeDigits(
      exponentAt < 0 ? [] : places(exponentAt, tokens.length),
      String(Math.abs(exponent)),
      false,
    ),
  };
  return tokens
    .map((t, i) => {
      if (t.k === "text") return t.s;
      if (t.k === "digit")
        return (
          i < wholeEnd
            ? text.whole
            : i < mantissaEnd
              ? text.decimals
              : text.exponent
        ).shift();
      if (t.k === "dot") return i === dotAt ? "." : "";
      if (t.k === "percent") return "%";
      if (t.k === "exponent")
        return `E${exponent < 0 ? "-" : t.plus ? "+" : ""}`;
      return t.k === "general" ? generalText(value) : "";
    })
    .join("");
}

/** Marks each `m` that stands for minutes: right after hours, or right before seconds. */
function markMinutes(tokens: readonly Token[]): void {
  const times = tokens.filter((t) => t.k === "time");
  times.forEach((t, i) => {
    if (t.unit === "m" && t.n <= 2 && !t.total)
      t.minutes = times[i - 1]?.unit === "h" || times[i + 1]?.unit === "s";
  });
}

function timeText(value: number, tokens: Token[], date1904: boolean): string {
  markMinutes(tokens);
  const shows = (unit: string): boolean =>
    tokens.some(
      (t) =>
        t.k === "time" &&
        t.unit === unit &&
        (unit !== "m" || t.total || t.minutes === true),
    );
  // `ss.00`: the digits after the dot are parts of a second.
  const secondsAt = tokens.findIndex((t) => t.k === "time" && t.unit === "s");
  let parts = 0;
  if (secondsAt >= 0 && tokens[secondsAt + 1]?.k === "dot")
    while (tokens[secondsAt + 2 + parts]?.k === "digit") parts++;
  parts = Math.min(parts, 3);
  // Rounded to the smallest unit shown, so 0.999999 as `h:mm` is not "23:60".
  const unit = shows("s")
    ? 10 ** -parts
    : shows("m")
      ? 60
      : shows("h")
        ? 3600
        : 0;
  const seconds =
    unit === 0
      ? Math.floor(value) * DAY_S
      : Math.round((value * DAY_S) / unit) * unit;
  const total = Math.floor(seconds + 1e-6);
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const d = new Date(epoch + total * 1000);
  const hour = Math.floor(total / 3600);
  const half = tokens.some((t) => t.k === "ampm");
  const pad = (v: number, n: number): string => String(v).padStart(n, "0");
  let part = 0;
  const fraction = pad(
    Math.round((seconds - total) * 10 ** parts),
    Math.max(1, parts),
  );
  return tokens
    .map((t) => {
      if (t.k === "text") return t.s;
      if (t.k === "digit") return fraction[part++] ?? "0";
      if (t.k === "ampm") {
        const s = d.getUTCHours() >= 12 ? "PM" : "AM";
        return t.short ? s.slice(0, 1) : s;
      }
      if (t.k !== "time")
        return { dot: ".", comma: ",", fraction: "/" }[t.k as string] ?? "";
      const { n } = t;
      const two = Math.min(n, 2);
      if (t.unit === "y")
        return n > 2
          ? pad(d.getUTCFullYear(), 4)
          : pad(d.getUTCFullYear() % 100, 2);
      if (t.unit === "d") {
        const name = DAYS[d.getUTCDay()] as string;
        return n > 3
          ? name
          : n === 3
            ? name.slice(0, 3)
            : pad(d.getUTCDate(), n);
      }
      if (t.unit === "h") {
        if (t.total) return pad(hour, n);
        return pad(half ? d.getUTCHours() % 12 || 12 : d.getUTCHours(), two);
      }
      if (t.unit === "s")
        return t.total ? pad(total, n) : pad(d.getUTCSeconds(), two);
      if (t.total) return pad(Math.floor(total / 60), n);
      if (t.minutes) return pad(d.getUTCMinutes(), two);
      const month = d.getUTCMonth();
      if (n === 3) return MONTHS_SHORT[month] as string;
      if (n > 3) return (MONTHS[month] as string).slice(0, n === 5 ? 1 : 99);
      return pad(month + 1, n);
    })
    .join("");
}

const generalText = (v: number): string => String(Number(v.toPrecision(11)));

/** The section for a value, and whether its minus sign is the section's own business. */
function choose(
  sections: readonly Section[],
  value: number,
): { section: Section | undefined; signed: boolean } {
  if (sections.some((s) => s.test))
    return {
      section: sections.find((s) => !s.test || s.test(value)),
      signed: true,
    };
  const i = value < 0 ? 1 : value === 0 ? 2 : 0;
  const section = sections[i];
  return section === undefined || (i === 1 && sections.length === 1)
    ? { section: sections[0], signed: true }
    : { section, signed: false };
}

/** The text Excel shows for `value`. Anything not understood falls back to the General text. Never throws. */
export function formatNumber(
  value: number,
  code: string,
  date1904 = false,
): string {
  if (!Number.isFinite(value)) return String(value);
  if (code.trim() === "") return generalText(value);
  const { section, signed } = choose(parse(code), value);
  if (section === undefined) return generalText(value);
  if (isTime(section))
    return value < 0 || value > MAX_DATE
      ? generalText(value)
      : timeText(value, section.tokens, date1904);
  const text = numberText(Math.abs(value), section.tokens);
  if (text === null) return generalText(value);
  return value < 0 && signed ? `-${text}` : text;
}
