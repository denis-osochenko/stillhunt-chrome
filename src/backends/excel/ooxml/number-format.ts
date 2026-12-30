/** Numbers as a cell shows them (excel LLD §4.4). Anything not covered shows the plain number. */

export const BUILTIN_FORMATS: Record<number, string> = {
  0: "General",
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
  47: "mm:ss.0",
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
const DAY = 86_400_000;

/** Pieces of a format: literal text, or a code of the format language. */
interface Piece {
  literal: boolean;
  text: string;
}

/** Splits at `;` outside quotes, escapes and brackets. */
function sections(format: string): string[] {
  const out = [""];
  for (const m of format.matchAll(/"[^"]*"?|\\.|\[[^\]]*\]?|[_*].|;|[^;]/gsu)) {
    if (m[0] === ";") out.push("");
    else out[out.length - 1] += m[0];
  }
  return out;
}

/** null when the section holds something that is not covered. */
function pieces(section: string): Piece[] | null {
  const out: Piece[] = [];
  const literal = (text: string): void => {
    out.push({ literal: true, text });
  };
  const code =
    /"([^"]*)"?|\\(.)|\[([^\]]*)\]|_(.)|\*(.)|(AM\/PM|A\/P)|(General)|([yY]+|[mM]+|[dD]+|[hH]+|[sS]+(?:\.0+)?)|([0#?.,]+)|(E[+-])|([\s\S])/giu;
  for (const m of section.matchAll(code)) {
    if (m[1] !== undefined || m[2] !== undefined) literal(m[1] ?? m[2] ?? "");
    else if (m[3] !== undefined) {
      const b = m[3];
      if (b.startsWith("$")) literal(b.slice(1).split("-")[0] as string);
      else if (/^(h+|m+|s+)$/i.test(b))
        out.push({ literal: false, text: `[${b.toLowerCase()}]` });
      else if (
        !/^(black|blue|cyan|green|magenta|red|white|yellow|color ?\d+)$/i.test(
          b,
        )
      )
        return null;
    } else if (m[4] !== undefined) literal(" ");
    else if (m[5] !== undefined) continue;
    else if (m[6] !== undefined)
      out.push({ literal: false, text: m[6].toUpperCase() });
    else if (m[7] !== undefined) out.push({ literal: false, text: "General" });
    else if (m[8] !== undefined)
      out.push({ literal: false, text: m[8].toLowerCase() });
    else if (m[9] !== undefined) {
      // A comma or full stop away from any digit is only text.
      if (/[0#?]/.test(m[9])) out.push({ literal: false, text: m[9] });
      else literal(m[9]);
    } else if (m[10] !== undefined) return null;
    else {
      const ch = m[11] as string;
      if (ch === "%") out.push({ literal: false, text: "%" });
      else if (ch === "/" || ch === "@" || /[a-z]/i.test(ch)) {
        if (ch !== "/") return null;
        out.push({ literal: false, text: "/" });
      } else literal(ch);
    }
  }
  return out;
}

const pad = (n: number, w: number): string => String(n).padStart(w, "0");
const isDate = (p: Piece): boolean =>
  !p.literal && /^(?:\[?[ymdhs]|AM|A\/P)/.test(p.text);

function dateText(
  value: number,
  ps: Piece[],
  date1904: boolean,
): string | null {
  if (value < 0) return null;
  const digits = Math.max(
    0,
    ...ps.map((p) => (/^s+\.(0+)$/.exec(p.text)?.[1] ?? "").length),
  );
  const unit = 10 ** Math.min(digits, 3);
  const seconds = Math.round(value * 86_400 * unit) / unit;
  let day = Math.floor(seconds / 86_400) + (date1904 ? 1462 : 0);
  // The 1900 system counts a 29 February that never was.
  if (!date1904 && day < 61) day += 1;
  const date = new Date(Date.UTC(1899, 11, 30) + day * DAY);
  if (Number.isNaN(date.getTime())) return null;
  const rest = seconds - Math.floor(seconds / 86_400) * 86_400;
  const h = Math.floor(rest / 3600);
  const mi = Math.floor((rest % 3600) / 60);
  const s = rest % 60;
  const half = ps.some((p) => !p.literal && /^A(M|\/P)/.test(p.text));
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const codes = ps.filter((p) => !p.literal && p.text !== "/");
  const minutes = (p: Piece): boolean => {
    const i = codes.indexOf(p);
    return (
      /^\[?h/.test(codes[i - 1]?.text ?? "") ||
      /^\[?s/.test(codes[i + 1]?.text ?? "")
    );
  };
  let out = "";
  for (const p of ps) {
    if (p.literal || p.text === "/") {
      out += p.text;
      continue;
    }
    const n = p.text.length;
    const c = p.text[0];
    if (p.text.startsWith("[")) {
      const per = { h: 3600, m: 60, s: 1 }[p.text[1] as "h" | "m" | "s"];
      out += pad(Math.floor((value * 86_400 + 1e-6) / per), n - 2);
    } else if (c === "y")
      out +=
        n > 2
          ? pad(date.getUTCFullYear(), 4)
          : pad(date.getUTCFullYear() % 100, 2);
    else if (c === "m" && minutes(p)) out += pad(mi, Math.min(n, 2));
    else if (c === "m") {
      const month = MONTHS[date.getUTCMonth()] as string;
      out +=
        n < 3
          ? pad(date.getUTCMonth() + 1, n)
          : n === 3
            ? month.slice(0, 3)
            : n === 5
              ? month[0]
              : month;
    } else if (c === "d") {
      const name = DAYS[date.getUTCDay()] as string;
      out +=
        n < 3 ? pad(date.getUTCDate(), n) : n === 3 ? name.slice(0, 3) : name;
    } else if (c === "h") out += pad(half ? h12 : h, Math.min(n, 2));
    else if (c === "s") {
      const whole = p.text.split(".")[0] as string;
      const fraction = n > whole.length ? n - whole.length - 1 : 0;
      const shown = fraction > 0 ? s.toFixed(fraction) : String(Math.floor(s));
      out += shown.padStart(
        Math.min(whole.length, 2) + (fraction > 0 ? fraction + 1 : 0),
        "0",
      );
    } else if (c === "A")
      out += p.text === "A/P" ? (h < 12 ? "A" : "P") : h < 12 ? "AM" : "PM";
    else return null;
  }
  return out;
}

/** Rounds as people do: 1.005 with two decimals is 1.01. */
function fixed(n: number, decimals: number): string {
  if (n >= 1e15) return n.toFixed(decimals);
  return shift(Math.round(shift(n, decimals)), -decimals).toFixed(decimals);
}

/** `n * 10 ** by` without binary error, also for a number that already prints with an exponent. */
function shift(n: number, by: number): number {
  const [mantissa, exponent = "0"] = String(n).split("e");
  return Number(`${mantissa}e${Number(exponent) + by}`);
}

function numberText(value: number, ps: Piece[]): string | null {
  const codes = ps.filter((p) => !p.literal && p.text !== "%");
  if (codes.length !== 1) return null;
  const code = (codes[0] as Piece).text;
  if (code === "General")
    return ps
      .map((p) => (p === codes[0] ? plainNumber(value) : p.text))
      .join("");
  const m = /^([0#?,]*?)(,*)(?:\.([0#?]*))?(,*)$/.exec(code);
  if (m === null) return null;
  const [whole, decimals] = [m[1] as string, m[3] ?? ""];
  const percents = ps.filter((p) => !p.literal && p.text === "%").length;
  const scaled =
    (value * 100 ** percents) /
    1000 ** ((m[2] as string).length + (m[4] as string).length);
  // Percentages of binary fractions: 0.07 * 100 is 7.000000000000001.
  const n = Number(scaled.toPrecision(15));
  if (!Number.isFinite(n) || Math.abs(n) >= 1e21) return null;
  let [int = "0", frac = ""] = fixed(Math.abs(n), decimals.length).split(".");
  for (let i = decimals.length; i > 0 && decimals[i - 1] === "#"; i--) {
    if (!frac.endsWith("0")) break;
    frac = frac.slice(0, -1);
  }
  const least = (whole.match(/0/g) ?? []).length;
  if (int === "0" && least === 0) int = "";
  int = int.padStart(least, "0");
  if (whole.includes(",")) int = int.replace(/\B(?=(\d{3})+$)/g, ",");
  const digits = int + (code.includes(".") ? `.${frac}` : "");
  return ps.map((p) => (p === codes[0] ? digits : p.text)).join("");
}

function plainNumber(value: number): string {
  return String(Number(value.toPrecision(15)));
}

/** The text a cell shows for a number with this format. */
export function displayText(
  value: number,
  format: string,
  date1904: boolean,
): string {
  const all = sections(format);
  const second = value < 0 && all.length > 1;
  const section = second
    ? all[1]
    : value === 0 && all.length > 2
      ? all[2]
      : all[0];
  const ps = pieces(section ?? "");
  if (ps === null || ps.length === 0) return plainNumber(value);
  let text: string | null;
  if (ps.some(isDate)) {
    text = ps.some(
      (p) => !p.literal && /[0#?%]/.test(p.text) && !/^s/.test(p.text),
    )
      ? null
      : dateText(value, ps, date1904);
  } else if (ps.every((p) => p.literal)) text = ps.map((p) => p.text).join("");
  else text = numberText(Math.abs(value), ps);
  if (text === null) return plainNumber(value);
  return value < 0 && !second ? `-${text}` : text;
}

/** Whether the format shows a date or a time. */
export function isDateFormat(format: string): boolean {
  return pieces(sections(format)[0] ?? "")?.some(isDate) ?? false;
}
