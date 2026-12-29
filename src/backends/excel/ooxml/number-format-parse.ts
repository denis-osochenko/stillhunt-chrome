/**
 * Parses a number format code into sections of tokens: quoted and escaped
 * text, digit placeholders, date and time codes, and bracketed elements.
 * Pure code, no DOM and no Node API (excel LLD §2).
 */

export type Token =
  | { t: "lit"; s: string }
  | { t: "digit"; c: string }
  | { t: "dot" }
  | { t: "comma" }
  | { t: "pct" }
  | { t: "general" }
  | { t: "text" }
  | { t: "date"; c: string; n: number }
  | { t: "elapsed"; c: string; n: number }
  | { t: "frac"; n: number }
  | { t: "ampm"; short: boolean };

/** Colour names dropped from brackets; anything else in brackets is unknown. */
const COLOUR =
  /^(black|blue|cyan|green|magenta|red|white|yellow|color\d{1,2})$/i;
/** What a code may show without quotes: some punctuation, and anything outside ASCII (£, €, 年). */
const PLAIN_LITERAL = /[$+\-():/ !^&'~{}<>=]|[\u0080-\uffff]/;
const ELAPSED = /^(h+|m+|s+)$/i;
/** Brackets that choose a language or its digits; the text is shown without them. */
const LANGUAGE = /^(dbnum\d|natnum\d+|[a-z]{3})$/i;

/** Splits a code on `;` outside quotes, brackets and escapes. */
export function splitSections(code: string): string[] {
  const sections: string[] = [];
  let current = "";
  let quoted = false;
  let bracketed = false;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i] as string;
    if (ch === "\\" && !quoted) {
      current += ch + (code[i + 1] ?? "");
      i++;
      continue;
    }
    if (ch === '"' && !bracketed) quoted = !quoted;
    else if (ch === "[" && !quoted) bracketed = true;
    else if (ch === "]" && !quoted) bracketed = false;
    if (ch === ";" && !quoted && !bracketed) {
      sections.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  sections.push(current);
  return sections.slice(0, 4);
}

export function tokenize(section: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < section.length) {
    const ch = section[i] as string;
    const lower = ch.toLowerCase();
    const upcoming = section.slice(i).toUpperCase();
    if (ch === '"') {
      const end = section.indexOf('"', i + 1);
      if (end < 0) throw new Error("unclosed quote");
      out.push({ t: "lit", s: section.slice(i + 1, end) });
      i = end + 1;
    } else if (ch === "\\") {
      out.push({ t: "lit", s: section[i + 1] ?? "" });
      i += 2;
    } else if (ch === "_") {
      out.push({ t: "lit", s: " " });
      i += 2;
    } else if (ch === "*") {
      i += 2;
    } else if (ch === "[") {
      const end = section.indexOf("]", i + 1);
      if (end < 0) throw new Error("unclosed bracket");
      out.push(...bracket(section.slice(i + 1, end)));
      i = end + 1;
    } else if (ch === "@") {
      out.push({ t: "text" });
      i++;
    } else if (ch === "0" || ch === "#" || ch === "?") {
      out.push({ t: "digit", c: ch });
      i++;
    } else if (ch === ".") {
      const prev = out[out.length - 1];
      let zeros = 0;
      if (prev?.t === "date" && prev.c === "s") {
        while (section[i + 1 + zeros] === "0") zeros++;
      }
      if (zeros > 0) {
        out.push({ t: "frac", n: zeros });
        i += 1 + zeros;
      } else {
        out.push({ t: "dot" });
        i++;
      }
    } else if (ch === ",") {
      out.push({ t: "comma" });
      i++;
    } else if (ch === "%") {
      out.push({ t: "pct" });
      i++;
    } else if (upcoming.startsWith("GENERAL")) {
      out.push({ t: "general" });
      i += 7;
    } else if ("ymdhs".includes(lower)) {
      let n = 1;
      while (section[i + n]?.toLowerCase() === lower) n++;
      out.push({ t: "date", c: lower, n });
      i += n;
    } else if (upcoming.startsWith("AM/PM")) {
      out.push({ t: "ampm", short: false });
      i += 5;
    } else if (upcoming.startsWith("A/P")) {
      out.push({ t: "ampm", short: true });
      i += 3;
    } else if (
      lower === "e" &&
      (section[i + 1] === "+" || section[i + 1] === "-")
    ) {
      throw new Error("scientific format");
    } else if (PLAIN_LITERAL.test(ch)) {
      out.push({ t: "lit", s: ch });
      i++;
    } else {
      throw new Error(`unhandled symbol ${ch}`);
    }
  }
  return out;
}

/**
 * `[...]`: elapsed time and currency symbols are shown, colours are dropped.
 * Conditions and anything else are unknown and make the whole code General.
 */
function bracket(body: string): Token[] {
  const lower = body.toLowerCase();
  if (COLOUR.test(body)) return [];
  if (!ELAPSED.test(body) && LANGUAGE.test(body)) return [];
  if (/^h+$/.test(lower)) return [{ t: "elapsed", c: "h", n: lower.length }];
  if (/^m+$/.test(lower)) return [{ t: "elapsed", c: "m", n: lower.length }];
  if (/^s+$/.test(lower)) return [{ t: "elapsed", c: "s", n: lower.length }];
  if (body.startsWith("$")) {
    const dash = body.indexOf("-");
    const symbol = body.slice(1, dash < 0 ? undefined : dash);
    return symbol ? [{ t: "lit", s: symbol }] : [];
  }
  throw new Error(`unhandled bracket [${body}]`);
}
