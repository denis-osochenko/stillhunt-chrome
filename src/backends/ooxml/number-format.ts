// The text a number cell shows, for the formats of excel LLD §4.3. It is only
// read and compared, never written; `,` and `.` are the separators.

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
  14: "m/d/yyyy",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "m/d/yyyy h:mm",
  37: "#,##0_);(#,##0)",
  38: "#,##0_);[Red](#,##0)",
  39: "#,##0.00_);(#,##0.00)",
  40: "#,##0.00_);[Red](#,##0.00)",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mm:ss.0",
  49: "@",
};

export const builtInFormat = (id: number): string =>
  // 27–36 and 50–58 are the East Asian date formats.
  BUILT_IN[id] ??
  ((id >= 27 && id <= 36) || (id >= 50 && id <= 58) ? "m/d/yyyy" : "General");

/** The format without literals, padding and bracketed parts. */
const bare = (format: string): string =>
  format.replace(/"[^"]*"|\\.|_.|\*.|\[(?![hms]+\])[^\]]*\]/gi, "");

export const isDateFormat = (format: string): boolean => {
  const code = bare(format.split(";")[0] ?? "");
  return !/general/i.test(code) && /[ymdhs]/i.test(code);
};

const general = (v: number): string => String(Number(v.toPrecision(11)));

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const DATE_TOKEN =
  /"([^"]*)"|\\(.)|_.|\*.|\[([hms]+)\]|\[[^\]]*\]|AM\/PM|A\/P|y+|m+|d+|h+|s+(?:\.0+)?|./gi;

function shownDate(value: number, format: string): string {
  const millis = Math.round(value * 86400000);
  // Serial 25569 is 1970-01-01.
  const d = new Date(millis - 25569 * 86400000);
  const tokens = [...format.matchAll(DATE_TOKEN)];
  const twelve = tokens.some((t) => /^(am\/pm|a\/p)$/i.test(t[0]));
  const kind = (t: string) => t[0]?.toLowerCase();
  const pad = (n: number, width: number) => String(n).padStart(width, "0");
  let previous = "";
  return tokens
    .map((m, i) => {
      const [t, quoted, escaped, elapsed] = m;
      if (quoted !== undefined) return quoted;
      if (escaped !== undefined) return escaped;
      if (elapsed !== undefined) {
        previous = "h";
        const unit = { h: 3600000, m: 60000, s: 1000 }[
          kind(elapsed) as "h" | "m" | "s"
        ];
        return pad(Math.floor(millis / unit), elapsed.length);
      }
      if (/^(am\/pm|a\/p)$/i.test(t)) {
        const half = d.getUTCHours() < 12 ? "AM" : "PM";
        return t.length === 3 ? (half[0] as string) : half;
      }
      if (t.startsWith("_") || t.startsWith("*") || t.startsWith("["))
        return "";
      const k = kind(t) as string;
      if (!"ymdhs".includes(k)) return t;
      // `m` is minutes after hours or before seconds.
      const next = tokens
        .slice(i + 1)
        .map((x) => kind(x[0]))
        .find((x) => x !== undefined && "ymdhs".includes(x));
      const minutes =
        k === "m" && t.length < 3 && (previous === "h" || next === "s");
      previous = k;
      if (k === "y")
        return t.length > 2
          ? String(d.getUTCFullYear())
          : pad(d.getUTCFullYear() % 100, 2);
      if (minutes) return pad(d.getUTCMinutes(), t.length);
      if (k === "m") {
        const month = MONTHS[d.getUTCMonth()] as string;
        if (t.length === 5) return month.slice(0, 1);
        if (t.length >= 3) return t.length === 3 ? month.slice(0, 3) : month;
        return pad(d.getUTCMonth() + 1, t.length);
      }
      if (k === "d") {
        const day = DAYS[d.getUTCDay()] as string;
        if (t.length >= 3) return t.length === 3 ? day.slice(0, 3) : day;
        return pad(d.getUTCDate(), t.length);
      }
      if (k === "h") {
        const h = d.getUTCHours();
        return pad(twelve ? h % 12 || 12 : h, t.length);
      }
      const [whole = "", fraction] = t.split(".");
      const seconds = pad(d.getUTCSeconds(), whole.length);
      return fraction === undefined
        ? seconds
        : `${seconds}.${pad(d.getUTCMilliseconds(), 3).slice(0, fraction.length)}`;
    })
    .join("");
}

/** A literal before or after the digits: quoted, escaped, currency or a plain sign. */
const LITERAL = String.raw`(?:"[^"]*"|\\.|_.|\[\$[^\]-]*(?:-[^\]]*)?\]|\[(?:Red|Black|Blue|Green|White|Yellow|Cyan|Magenta)\]|[$€£¥₴₹ ()+\-:/!^&'~{}<>=])`;
const NUMBER = new RegExp(
  `^(${LITERAL}*)([#0,]*[#0](?:\\.[0#]+)?|[#0]*\\.[0#]+)(,*)(%?)(${LITERAL}*)$`,
  "i",
);

const literalText = (s: string): string =>
  s.replace(
    /"([^"]*)"|\\(.)|_(.)|\[\$([^\]-]*)(?:-[^\]]*)?\]|\[[a-z]+\]|(.)/gi,
    (_, quoted, escaped, padding, currency, plain) =>
      quoted ?? escaped ?? (padding ? " " : (currency ?? plain ?? "")),
  );

function shownNumber(value: number, format: string): string | null {
  const sections = format.match(/(?:"[^"]*"|\\.|[^;])+|(?<=;|^)(?=;|$)/g) ?? [];
  let section = sections[0] ?? "";
  let n = value;
  if (value < 0 && sections.length > 1) {
    section = sections[1] as string;
    n = -value;
  } else if (value === 0 && sections.length > 2)
    section = sections[2] as string;
  const m = NUMBER.exec(section);
  if (!m) return null;
  const [, before = "", digits = "", scale = "", percent, after = ""] = m;
  let v = Math.abs(n) / 1000 ** scale.length;
  if (percent) v *= 100;
  const [whole = "", fraction = ""] = digits.split(".");
  const places = fraction.length;
  let text = v.toFixed(places);
  // `#` places drop trailing zeros.
  const optional = fraction.length - fraction.replace(/#+$/, "").length;
  for (let i = 0; i < optional && text.endsWith("0"); i++)
    text = text.slice(0, -1);
  const [units = "", dec = ""] = text.split(".");
  let int = units;
  const least = whole.replace(/[^0]/g, "").length;
  if (int === "0" && least === 0) int = "";
  int = int.padStart(least, "0");
  if (whole.includes(",")) int = int.replace(/\B(?=(\d{3})+$)/g, ",");
  const sign = n < 0 && Number(text) !== 0 ? "-" : "";
  return `${sign}${literalText(before)}${int}${dec ? `.${dec}` : ""}${percent}${literalText(after)}`;
}

export function shownText(value: number | boolean, format: string): string {
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (!Number.isFinite(value)) return String(value);
  if (/^(general|@)?$/i.test(format)) return general(value);
  if (isDateFormat(format))
    return value < 0 ? general(value) : shownDate(value, format);
  return shownNumber(value, format) ?? general(value);
}
