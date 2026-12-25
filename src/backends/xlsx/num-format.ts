// Number formats: which show dates, and how a typed number looks in its cell (Excel HLD §5).

const BUILTIN: Record<number, string> = {
  0: "General",
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  5: '"$"#,##0_);\\("$"#,##0\\)',
  6: '"$"#,##0_);[Red]\\("$"#,##0\\)',
  7: '"$"#,##0.00_);\\("$"#,##0.00\\)',
  8: '"$"#,##0.00_);[Red]\\("$"#,##0.00\\)',
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  12: "# ?/?",
  13: "# ??/??",
  14: "yyyy-mm-dd", // the computer's short date; we show ISO
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "yyyy-mm-dd h:mm",
  37: "#,##0_);\\(#,##0\\)",
  38: "#,##0_);[Red]\\(#,##0\\)",
  39: "#,##0.00_);\\(#,##0.00\\)",
  40: "#,##0.00_);[Red]\\(#,##0.00\\)",
  41: "#,##0_);\\(#,##0\\)",
  42: '"$"#,##0_);\\("$"#,##0\\)',
  43: "#,##0.00_);\\(#,##0.00\\)",
  44: '"$"#,##0.00_);\\("$"#,##0.00\\)',
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mm:ss.0",
  48: "##0.0E+0",
  49: "@",
};

/** Built-in ids whose format depends on the language of Excel, but which are always dates or times. */
const LOCAL_DATE = (id: number): boolean =>
  (id >= 27 && id <= 36) || (id >= 50 && id <= 58);

export function builtinFormat(id: number): string {
  return BUILTIN[id] ?? (LOCAL_DATE(id) ? "yyyy-mm-dd" : "General");
}

interface Token {
  kind: "text" | "code" | "date" | "number" | "elapsed";
  text: string;
}

const TOKEN =
  /"([^"]*)"?|\\(.)|_.|\*.|\[([^\]]*)\]|(AM\/PM|A\/P)|(General)|([yY]+|[mM]+|[dD]+|[hH]+|[sS]+(?:\.0+)?|[bBeEgG]+(?![+-]))|(E[+-][0#?]+|[0#?.,/%@])|([\s\S])/gi;

/** One section of a format as tokens; colours and conditions are left out. */
function tokens(section: string): Token[] {
  const out: Token[] = [];
  for (const m of section.matchAll(TOKEN)) {
    const [all, quoted, escaped, bracket, ampm, general, date, num, other] = m;
    if (quoted !== undefined || all === '"')
      out.push({ kind: "text", text: quoted ?? "" });
    else if (escaped !== undefined) out.push({ kind: "text", text: escaped });
    else if (bracket !== undefined) {
      if (/^(h+|m+|s+)$/i.test(bracket))
        out.push({ kind: "elapsed", text: bracket.toLowerCase() });
      const currency = /^\$([^-]*)/.exec(bracket)?.[1];
      if (currency) out.push({ kind: "text", text: currency });
    } else if (ampm !== undefined) out.push({ kind: "date", text: "AM/PM" });
    else if (general !== undefined) out.push({ kind: "code", text: "General" });
    else if (date !== undefined)
      out.push({ kind: "date", text: date.toLowerCase() });
    else if (num !== undefined) out.push({ kind: "number", text: num });
    else if (other !== undefined) out.push({ kind: "text", text: other });
  }
  return out;
}

/** Splits at the semicolons outside quotes, brackets and escapes. */
function sections(code: string): string[] {
  const out = [""];
  for (const [part] of code.matchAll(/"[^"]*"?|\\.|\[[^\]]*\]|[\s\S]/g))
    if (part === ";") out.push("");
    else out[out.length - 1] += part;
  return out;
}

const isDateToken = (t: Token): boolean =>
  t.kind === "elapsed" || (t.kind === "date" && /^[ymdhs]/.test(t.text));

/** Whether a number with this format shows as a date or a time. */
export function isDateFormat(code: string): boolean {
  return tokens(sections(code)[0] ?? "").some(isDateToken);
}

/** A number as Excel's General format shows it in a wide cell. */
function general(value: number): string {
  if (value === 0) return "0";
  const abs = Math.abs(value);
  if (abs >= 1e11 || abs < 1e-9)
    return value
      .toExponential(5)
      .replace(/\.?0+e/, "e")
      .replace(/e([+-])(\d)$/, "e$10$2")
      .toUpperCase();
  // Eleven characters, as in a cell; fewer only for whole numbers.
  const whole = Math.trunc(abs).toString().length;
  return String(Number(value.toFixed(Math.min(9, Math.max(0, 10 - whole)))));
}

/** Rounds half away from zero, reading 1.005 as it is written, not as it is stored. */
function fixed(value: number, places: number): string {
  const [digits = "0", exponent = "0"] = String(value).split("e");
  const up = Math.round(Number(`${digits}e${Number(exponent) + places}`));
  if (!Number.isFinite(up) || Math.abs(up) > Number.MAX_SAFE_INTEGER)
    return value.toFixed(places);
  const text = String(up).padStart(places + 1, "0");
  return places === 0
    ? text
    : `${text.slice(0, -places)}.${text.slice(-places)}`;
}

/** The digits of `value` in a pattern such as `#,##0.0#`. */
function digits(value: number, pattern: string): string {
  const [whole = "", ...rest] = pattern.split(".");
  const decimals = rest.join("").replace(/[^0#?]/g, "");
  const [int = "0", frac = ""] = fixed(value, decimals.length).split(".");
  const least = (whole.match(/0/g) ?? []).length;
  let shown = (int === "0" ? "" : int).padStart(least, "0");
  if (/[0#?],+[0#?]/.test(whole))
    shown = shown.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  let end = frac.length;
  while (end > 0 && frac[end - 1] === "0" && decimals[end - 1] !== "0") end--;
  return pattern.includes(".") ? `${shown}.${frac.slice(0, end)}` : shown;
}

/** Null when the pattern is one we do not draw (fractions, exponents). */
function formatPlain(value: number, parts: readonly Token[]): string | null {
  const pattern = parts
    .filter((t) => t.kind === "number")
    .map((t) => t.text)
    .join("");
  if (/[/E@]/i.test(pattern)) return null;
  if (!/[0#?]/.test(pattern)) return parts.map((t) => t.text).join("");
  let scaled = value;
  for (const c of pattern) if (c === "%") scaled *= 100;
  const bare = pattern.replaceAll("%", "");
  const thousands = /,+(?=\.|$)/.exec(bare)?.[0].length ?? 0;
  scaled /= 1000 ** thousands;
  // Undo what the multiplication itself added (0.07 * 100).
  scaled = Number(scaled.toPrecision(15));
  const shown = digits(scaled, bare.replace(/,+(?=\.|$)/, ""));
  let written = false;
  let out = "";
  for (const t of parts)
    if (t.kind !== "number") out += t.text;
    else if (t.text === "%") out += "%";
    else if (!written) {
      out += shown;
      written = true;
    }
  return out;
}

const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );
const DAYS = "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(
  " ",
);

function formatDate(serial: number, parts: readonly Token[]): string {
  const hundredths = /^s+\.0/.test(
    parts.find((t) => /^s/.test(t.text))?.text ?? "",
  );
  // Without fractions the last shown second is rounded, as Excel does.
  const step = hundredths ? 1 : 1000;
  const ms = Math.round((serial * 86_400_000) / step) * step;
  // Serials up to 60 count a 29 February 1900 that never was.
  const date = new Date(Date.UTC(1899, 11, serial < 60 ? 31 : 30) + ms);
  const pad = (n: number, width: number): string =>
    String(n).padStart(width, "0");
  const half = parts.some((t) => t.text === "AM/PM");
  const hours = date.getUTCHours();
  const clock = parts.filter((t) => isDateToken(t) || t.text === "AM/PM");
  return parts
    .map((t) => {
      const w = t.text.length;
      if (t.kind === "elapsed") {
        const unit = { h: 3_600_000, m: 60_000, s: 1000 }[t.text[0] as "h"];
        return pad(Math.floor(ms / unit), w);
      }
      if (t.kind !== "date") return t.text;
      const at = clock.indexOf(t);
      const minutes =
        /^h/.test(clock[at - 1]?.text ?? "") ||
        /^s/.test(clock[at + 1]?.text ?? "");
      switch (t.text[0]) {
        case "y":
          return w > 2
            ? String(date.getUTCFullYear())
            : pad(date.getUTCFullYear() % 100, 2);
        case "m": {
          if (minutes && w <= 2) return pad(date.getUTCMinutes(), w);
          const name = MONTHS[date.getUTCMonth()] ?? "";
          if (w === 5) return name.slice(0, 1);
          if (w > 2) return w === 3 ? name.slice(0, 3) : name;
          return pad(date.getUTCMonth() + 1, w);
        }
        case "d": {
          const name = DAYS[date.getUTCDay()] ?? "";
          if (w > 2) return w === 3 ? name.slice(0, 3) : name;
          return pad(date.getUTCDate(), w);
        }
        case "h":
          return pad(half ? hours % 12 || 12 : hours, Math.min(w, 2));
        case "s": {
          const [whole = "s", part = ""] = t.text.split(".");
          const fraction = pad(date.getUTCMilliseconds(), 3).padEnd(9, "0");
          return (
            pad(date.getUTCSeconds(), whole.length) +
            (part && `.${fraction.slice(0, part.length)}`)
          );
        }
        case "A":
          return hours < 12 ? "AM" : "PM";
        default:
          return "";
      }
    })
    .join("");
}

/**
 * A number as its cell shows it. Formats we do not draw (fractions, exponents,
 * conditions) show the plain number.
 */
export function formatNumber(value: number, code: string): string {
  const all = sections(code);
  if (/\[[<>=]/.test(code)) return general(value);
  const [positive = "General", negative, zero] = all;
  let section = positive;
  let shown = value;
  let sign = "";
  if (value < 0 && negative !== undefined) {
    section = negative;
    shown = -value;
  } else if (value === 0 && zero !== undefined) section = zero;
  const parts = tokens(section);
  if (parts.some(isDateToken))
    return value < 0 ? general(value) : formatDate(value, parts);
  if (shown < 0) {
    sign = "-";
    shown = -shown;
  }
  if (parts.length === 0) return positive === "" ? general(value) : "";
  if (parts.some((t) => t.kind === "code"))
    return (
      sign +
      parts.map((t) => (t.kind === "code" ? general(shown) : t.text)).join("")
    );
  const text = formatPlain(shown, parts);
  if (text === null) return general(value);
  // "-0.00" shows without its sign.
  return (/[1-9]/.test(text) ? sign : "") + text;
}
