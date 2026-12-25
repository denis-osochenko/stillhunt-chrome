/**
 * Tokenises one section of an Excel format code. Each token stands for one
 * construct: literal text, a digit placeholder, a date field, and so on.
 */

export type DateCh = "year" | "month" | "minute" | "day" | "hour" | "second";
export type Token =
  | { kind: "lit"; text: string }
  | { kind: "slash" }
  | { kind: "digit"; ch: "0" | "#" | "?" }
  | { kind: "point" }
  | { kind: "comma" }
  | { kind: "pct" }
  | { kind: "exp"; letter: string; plus: boolean }
  | { kind: "general" }
  | { kind: "date"; ch: DateCh; n: number }
  | { kind: "ampm"; long: boolean }
  | { kind: "frac"; n: number }
  | { kind: "elapsed"; ch: "hour" | "minute" | "second"; n: number };

export const unsupported = (): Error => new Error("unsupported format code");

/** Splits on `;` outside quotes, brackets and escapes. */
export function splitSections(code: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  let inBracket = false;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (!quoted && !inBracket && c === "\\") {
      current += c + (code[i + 1] ?? "");
      i++;
      continue;
    }
    if (c === '"' && !inBracket) quoted = !quoted;
    else if (!quoted && c === "[") inBracket = true;
    else if (!quoted && c === "]") inBracket = false;
    if (c === ";" && !quoted && !inBracket) {
      parts.push(current);
      current = "";
    } else {
      current += c;
    }
  }
  parts.push(current);
  return parts;
}

const DATE_CH = new Map<string, DateCh>([
  ["y", "year"],
  ["m", "month"],
  ["d", "day"],
  ["h", "hour"],
  ["s", "second"],
]);

function bracketToken(body: string): Token {
  if (body.startsWith("$")) {
    // [$€-407] keeps the symbol, [$-409] is only a locale and shows nothing.
    return { kind: "lit", text: body.slice(1).split("-")[0] ?? "" };
  }
  const elapsed = /^(h+|m+|s+)$/i.exec(body);
  if (elapsed) {
    const unit = /^h/i.test(body)
      ? "hour"
      : /^m/i.test(body)
        ? "minute"
        : "second";
    return { kind: "elapsed", ch: unit, n: body.length };
  }
  if (
    /^(black|blue|cyan|green|magenta|red|white|yellow|color ?\d+)$/i.test(body)
  ) {
    return { kind: "lit", text: "" };
  }
  throw unsupported();
}

export function tokenize(section: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < section.length) {
    const c = section.charAt(i);
    const rest = section.slice(i);
    const prev = out.at(-1);
    const dateCh = DATE_CH.get(c.toLowerCase());
    if (c === '"') {
      const end = section.indexOf('"', i + 1);
      const stop = end < 0 ? section.length : end;
      out.push({ kind: "lit", text: section.slice(i + 1, stop) });
      i = stop + 1;
    } else if (c === "\\" || c === "_") {
      out.push({ kind: "lit", text: c === "_" ? " " : (section[i + 1] ?? "") });
      i += 2;
    } else if (c === "*") {
      i += 2;
    } else if (c === "[") {
      const end = section.indexOf("]", i);
      if (end < 0) throw unsupported();
      out.push(bracketToken(section.slice(i + 1, end)));
      i = end + 1;
    } else if (/^general/i.test(rest)) {
      out.push({ kind: "general" });
      i += 7;
    } else if (/^(am\/pm|a\/p)/i.test(rest)) {
      const long = /^am/i.test(rest);
      out.push({ kind: "ampm", long });
      i += long ? 5 : 3;
    } else if (/^e[+-]/i.test(rest)) {
      out.push({ kind: "exp", letter: c, plus: rest[1] === "+" });
      i += 2;
    } else if (dateCh) {
      let n = 1;
      while (section.charAt(i + n).toLowerCase() === c.toLowerCase()) n++;
      out.push({ kind: "date", ch: dateCh, n });
      i += n;
    } else if (
      c === "." &&
      prev?.kind === "date" &&
      prev.ch === "second" &&
      /^\.0/.test(rest)
    ) {
      const zeros = /^\.(0+)/.exec(rest)?.[1]?.length ?? 1;
      out.push({ kind: "frac", n: zeros });
      i += zeros + 1;
    } else {
      out.push(plainToken(c));
      i++;
    }
  }
  return out;
}

function plainToken(c: string): Token {
  switch (c) {
    case "0":
    case "#":
    case "?":
      return { kind: "digit", ch: c };
    case ".":
      return { kind: "point" };
    case ",":
      return { kind: "comma" };
    case "%":
      return { kind: "pct" };
    case "/":
      return { kind: "slash" };
    case "@":
      throw unsupported();
    default:
      return { kind: "lit", text: c };
  }
}

export const isDateToken = (t: Token): boolean =>
  t.kind === "date" || t.kind === "ampm" || t.kind === "elapsed";

/** Text of a token that stands for itself; placeholders show nothing here. */
export function literal(t: Token): string {
  switch (t.kind) {
    case "lit":
      return t.text;
    case "slash":
      return "/";
    case "pct":
      return "%";
    case "point":
      return ".";
    case "comma":
      return ",";
    default:
      return "";
  }
}
