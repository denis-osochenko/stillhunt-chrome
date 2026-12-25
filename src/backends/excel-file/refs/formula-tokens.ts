/** Left-to-right tokens of a formula, and the sheet prefixes that open a reference. */

// ---- tokens -------------------------------------------------------------

type TokKind =
  "str" | "quoted" | "bracket" | "word" | "error" | "hash" | "ws" | "op";

/** One token; `raw` is the exact text, `name` is the unescaped name of a quoted token. */
export interface Tok {
  kind: TokKind;
  raw: string;
  name: string;
}

/** Characters that end a word. Excel names cannot contain them, and `$`, `.`, `_`, `?` and letters of any script stay in words. */
const DELIMS = "\"'[](){},;:!+-*/^&%=<>@#";
const ERROR_CHAR = /[A-Za-z0-9/?!_]/;
const SPACE = /\s/;

function isDelim(c: string): boolean {
  return DELIMS.includes(c) || SPACE.test(c);
}

function runEnd(f: string, i: number, keep: (c: string) => boolean): number {
  let j = i;
  while (j < f.length && keep(f[j] ?? "")) j++;
  return j;
}

/** Index after the quote that closes the text starting at `i`; a doubled quote is one quote inside. */
function quoteEnd(f: string, i: number): number {
  const q = f[i] ?? "";
  for (let j = i + 1; j < f.length; j++) {
    if (f[j] !== q) continue;
    if (f[j + 1] === q) {
      j++;
      continue;
    }
    return j + 1;
  }
  throw new Error("unterminated text in formula");
}

/** Index after the `]` that closes the bracket at `i`; nested brackets count, and `'` escapes the next character. */
function bracketEnd(f: string, i: number): number {
  let depth = 0;
  for (let j = i; j < f.length; j++) {
    const c = f[j] ?? "";
    if (c === "'") {
      j++;
    } else if (c === "[") {
      depth++;
    } else if (c === "]" && --depth === 0) {
      return j + 1;
    }
  }
  throw new Error("unterminated [ in formula");
}

export function tokenise(f: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < f.length) {
    const c = f[i] ?? "";
    let end: number;
    let kind: TokKind;
    if (c === '"') {
      end = quoteEnd(f, i);
      kind = "str";
    } else if (c === "'") {
      end = quoteEnd(f, i);
      kind = "quoted";
    } else if (c === "[") {
      end = bracketEnd(f, i);
      kind = "bracket";
    } else if (SPACE.test(c)) {
      end = runEnd(f, i, (ch) => SPACE.test(ch));
      kind = "ws";
    } else if (c === "#") {
      end = runEnd(f, i + 1, (ch) => ERROR_CHAR.test(ch));
      kind = end === i + 1 ? "hash" : "error";
    } else if (DELIMS.includes(c)) {
      end = i + 1;
      kind = "op";
    } else {
      end = runEnd(f, i, (ch) => !isDelim(ch));
      kind = "word";
    }
    const raw = f.slice(i, end);
    const name =
      kind === "quoted" ? raw.slice(1, -1).replaceAll("''", "'") : raw;
    out.push({ kind, raw, name });
    i = end;
  }
  return out;
}

/** Words shaped like a cell, valid or not: an unquoted sheet name never looks like one. */
export const CELL_SHAPE = /^\$?[A-Za-z]{1,3}\$?[0-9]+$/;

export function isOp(t: Tok | undefined, s: string): boolean {
  return t !== undefined && t.kind === "op" && t.raw === s;
}

export function skipWs(t: Tok[], i: number): number {
  let j = i;
  while (t[j]?.kind === "ws") j++;
  return j;
}

export interface Prefix {
  names: string[];
  external: boolean;
  next: number;
}

/** A sheet name at `j`: quoted (any text), or an unquoted word that is not cell-shaped. */
function nameAt(
  t: Tok[],
  j: number,
): { name: string; external: boolean } | null {
  const tok = t[j];
  if (!tok) return null;
  if (tok.kind === "quoted")
    return { name: tok.name, external: tok.name.includes("[") };
  if (
    tok.kind === "word" &&
    !tok.raw.includes("$") &&
    !CELL_SHAPE.test(tok.raw)
  ) {
    return { name: tok.raw, external: false };
  }
  return null;
}

/** `Tab!`, `'Tab'!`, `[1]Tab!` or a three-dimensional `First:Last!`. */
export function sheetPrefix(t: Tok[], i: number): Prefix | null {
  let j = i;
  let external = false;
  if (t[j]?.kind === "bracket") {
    external = true;
    j++;
  }
  const a = nameAt(t, j);
  if (!a) return null;
  external = external || a.external;
  j++;
  if (isOp(t[j], ":")) {
    const b = nameAt(t, j + 1);
    if (b && isOp(t[j + 2], "!")) {
      return {
        names: [a.name, b.name],
        external: external || b.external,
        next: j + 3,
      };
    }
  }
  if (isOp(t[j], "!")) return { names: [a.name], external, next: j + 1 };
  return null;
}
