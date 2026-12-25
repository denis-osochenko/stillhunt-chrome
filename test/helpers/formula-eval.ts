/**
 * A small evaluator for the spreadsheet formulas the rule builder writes: the
 * subset of Excel/Sheets functions and operators it uses, nothing more. Test
 * only: it lets a test check what a formula decides, cell by cell.
 */

export interface EvalContext {
  /** The row the formula sits in (ROW()). */
  row?: number;
  /** Cell texts by A1 reference without `$`, e.g. "E1"; a missing cell is empty. */
  cells?: Record<string, string>;
}

/** A string literal as written: `raw` is the text between the quotes, doubled quotes kept. */
export interface StringLiteral {
  raw: string;
  value: string;
}

/** What FIND gives when the text is not found (an error value, not a number). */
const ERROR = Symbol("error");
type Value = string | number | boolean | typeof ERROR;

type Token =
  | { kind: "string"; literal: StringLiteral }
  | { kind: "number"; value: number }
  | { kind: "ref"; text: string }
  | { kind: "name"; text: string }
  | { kind: "op"; text: string };

const OPERATORS = /^(<>|<=|>=|[=<>&(),])/;
const REF = /^\$?[A-Za-z]{1,3}\$?\d+/;
const NUMBER = /^\d+(\.\d+)?/;
const NAME = /^[A-Za-z]+/;

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i] as string;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"') {
      // A doubled quote is one quote inside the literal.
      let j = i + 1;
      let value = "";
      for (;;) {
        if (j >= src.length) throw new Error("unterminated string literal");
        if (src[j] === '"') {
          if (src[j + 1] !== '"') break;
          value += '"';
          j += 2;
          continue;
        }
        value += src[j];
        j++;
      }
      out.push({
        kind: "string",
        literal: { raw: src.slice(i + 1, j), value },
      });
      i = j + 1;
      continue;
    }
    const rest = src.slice(i);
    let m = OPERATORS.exec(rest);
    if (m !== null) {
      out.push({ kind: "op", text: m[0] });
      i += m[0].length;
      continue;
    }
    m = REF.exec(rest);
    if (m !== null) {
      out.push({ kind: "ref", text: m[0] });
      i += m[0].length;
      continue;
    }
    m = NUMBER.exec(rest);
    if (m !== null) {
      out.push({ kind: "number", value: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    m = NAME.exec(rest);
    if (m !== null) {
      out.push({ kind: "name", text: m[0] });
      i += m[0].length;
      continue;
    }
    throw new Error(`unexpected character ${JSON.stringify(ch)} at ${i}`);
  }
  return out;
}

function asText(v: Value): string {
  if (v === ERROR) throw new Error("error value used as text");
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  return String(v);
}

function truthy(v: Value): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  throw new Error(`not a logical value: ${String(v)}`);
}

/** Excel comparison: text ignores case; numbers compare as numbers. */
function compare(op: string, a: Value, b: Value): boolean {
  if (a === ERROR || b === ERROR) throw new Error("error value compared");
  if (typeof a === "string" && typeof b === "string") {
    const x = a.toLowerCase();
    const y = b.toLowerCase();
    switch (op) {
      case "=":
        return x === y;
      case "<>":
        return x !== y;
      case "<":
        return x < y;
      case ">":
        return x > y;
      case "<=":
        return x <= y;
      default:
        return x >= y;
    }
  }
  if (typeof a === typeof b && typeof a === "number") {
    const x = a;
    const y = b as number;
    switch (op) {
      case "=":
        return x === y;
      case "<>":
        return x !== y;
      case "<":
        return x < y;
      case ">":
        return x > y;
      case "<=":
        return x <= y;
      default:
        return x >= y;
    }
  }
  if (op === "=") return a === b;
  if (op === "<>") return a !== b;
  throw new Error(`cannot order ${String(a)} and ${String(b)}`);
}

/** TRIM in Sheets/Excel: drops leading and trailing spaces, collapses runs of spaces; tabs and NBSP stay. */
function trimSpaces(s: string): string {
  return s.replace(/ +/g, " ").replace(/^ | $/g, "");
}

function call(name: string, args: Value[], ctx: EvalContext): Value {
  const [a = "", b = "", c = ""] = args;
  switch (name.toUpperCase()) {
    case "AND":
      return args.every(truthy);
    case "OR":
      return args.some(truthy);
    case "NOT":
      return !truthy(a);
    case "N":
      if (typeof a === "number") return a;
      if (typeof a === "boolean") return a ? 1 : 0;
      return 0;
    case "ROW":
      if (args.length === 0) return ctx.row ?? 1;
      throw new Error("ROW with an argument is not supported");
    case "LOWER":
      return asText(a).toLowerCase();
    case "TRIM":
      return trimSpaces(asText(a));
    case "SUBSTITUTE": {
      const text = asText(a);
      const old = asText(b);
      return old === "" ? text : text.split(old).join(asText(c));
    }
    case "CHAR":
      return String.fromCharCode(Number(a));
    case "RIGHT": {
      const s = asText(a);
      const k = Number(b);
      return k <= 0 ? "" : s.slice(Math.max(0, s.length - k));
    }
    case "REPT":
      return asText(a).repeat(Number(b));
    case "FIND": {
      const at = asText(b).indexOf(asText(a));
      return at < 0 ? ERROR : at + 1;
    }
    case "ISNUMBER":
      return typeof a === "number";
    default:
      throw new Error(`function ${name} is not supported`);
  }
}

class Parser {
  private pos = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly ctx: EvalContext,
  ) {}

  done(): boolean {
    return this.pos === this.tokens.length;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private isOp(text: string): boolean {
    const t = this.peek();
    return t?.kind === "op" && t.text === text;
  }

  private expectOp(text: string): void {
    if (!this.isOp(text)) throw new Error(`expected ${text}`);
    this.pos++;
  }

  comparison(): Value {
    const left = this.concat();
    const t = this.peek();
    if (t?.kind === "op" && /^(=|<>|<|>|<=|>=)$/.test(t.text)) {
      this.pos++;
      return compare(t.text, left, this.concat());
    }
    return left;
  }

  private concat(): Value {
    let v = this.primary();
    while (this.isOp("&")) {
      this.pos++;
      v = asText(v) + asText(this.primary());
    }
    return v;
  }

  private primary(): Value {
    const t = this.peek();
    if (t === undefined) throw new Error("unexpected end of formula");
    this.pos++;
    switch (t.kind) {
      case "string":
        return t.literal.value;
      case "number":
        return t.value;
      case "ref":
        return this.ctx.cells?.[t.text.replace(/\$/g, "").toUpperCase()] ?? "";
      case "name": {
        this.expectOp("(");
        const args: Value[] = [];
        if (!this.isOp(")")) {
          args.push(this.comparison());
          while (this.isOp(",")) {
            this.pos++;
            args.push(this.comparison());
          }
        }
        this.expectOp(")");
        return call(t.text, args, this.ctx);
      }
      case "op":
        if (t.text !== "(") throw new Error(`unexpected ${t.text}`);
        {
          const v = this.comparison();
          this.expectOp(")");
          return v;
        }
    }
  }
}

/** Evaluates one formula (a leading `=` is optional). */
export function evaluate(formula: string, ctx: EvalContext = {}): Value {
  const src = formula.startsWith("=") ? formula.slice(1) : formula;
  const parser = new Parser(tokenize(src), ctx);
  const v = parser.comparison();
  if (!parser.done()) throw new Error("unexpected tokens after the formula");
  return v;
}

/** Every string literal in a formula, in order. */
export function stringLiterals(formula: string): StringLiteral[] {
  return tokenize(formula.startsWith("=") ? formula.slice(1) : formula)
    .filter((t): t is Extract<Token, { kind: "string" }> => t.kind === "string")
    .map((t) => t.literal);
}
