/** Evaluates the few spreadsheet functions the colour rules use. */

type Value = string | number | boolean | Fault;
const FAULT = Symbol("#VALUE!");
type Fault = typeof FAULT;

const text = (v: Value): string => String(v as string | number | boolean);

const FUNCTIONS: Record<string, (args: Value[]) => Value> = {
  AND: (a) => a.every(Boolean),
  OR: (a) => a.some(Boolean),
  NOT: ([v]) => !v,
  N: ([v]) => (typeof v === "number" ? v : 0),
  ISNUMBER: ([v]) => typeof v === "number",
  ISERROR: ([v]) => v === FAULT,
  FIND: ([what, within]) => {
    const at = text(within as Value).indexOf(text(what as Value));
    return at < 0 ? FAULT : at + 1;
  },
  TRIM: ([v]) =>
    text(v as Value)
      .replace(/ +/g, " ")
      .replace(/^ | $/g, ""),
  RIGHT: ([v, n]) => text(v as Value).slice(-Number(n)),
  SUBSTITUTE: ([v, from, to]) =>
    text(v as Value).replaceAll(text(from as Value), text(to as Value)),
  REPT: ([v, n]) => text(v as Value).repeat(Number(n)),
  LOWER: ([v]) => text(v as Value).toLowerCase(),
  CHAR: ([n]) => String.fromCharCode(Number(n)),
};

const TOKEN =
  /\s*("(?:[^"]|"")*"|\$?[A-Z]+\$?\d+|[A-Z]+(?=\()|\d+|<>|[(),&=<>])/y;

/** `formula` in row `row` whose referenced cell holds `cell`. */
export function evaluate(formula: string, cell: string, row = 2): Value {
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < formula.length) {
    const m = TOKEN.exec(formula);
    if (!m) throw new Error(`Cannot read ${formula}`);
    tokens.push(m[1] as string);
  }
  let at = 0;
  const primary = (): Value => {
    const t = tokens[at++] as string;
    if (t.startsWith('"')) return t.slice(1, -1).replace(/""/g, '"');
    if (/^\d+$/.test(t)) return Number(t);
    if (/\d$/.test(t)) return cell;
    const args: Value[] = [];
    at++; // (
    while (tokens[at] !== ")") {
      args.push(compare());
      if (tokens[at] === ",") at++;
    }
    at++;
    if (t === "ROW") return row;
    const fn = FUNCTIONS[t];
    if (!fn) throw new Error(`Unknown function ${t}`);
    if (t !== "ISERROR" && t !== "ISNUMBER" && args.includes(FAULT))
      return FAULT;
    return fn(args);
  };
  const concat = (): Value => {
    let out = primary();
    while (tokens[at] === "&") {
      at++;
      out = text(out) + text(primary());
    }
    return out;
  };
  const compare = (): Value => {
    const left = concat();
    const op = tokens[at];
    if (op !== "=" && op !== "<>" && op !== ">" && op !== "<") return left;
    at++;
    const right = concat();
    if (op === "=") return left === right;
    if (op === "<>") return left !== right;
    return op === ">"
      ? Number(left) > Number(right)
      : Number(left) < Number(right);
  };
  return compare();
}
