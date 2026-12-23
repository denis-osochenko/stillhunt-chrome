/** An evaluator for the few Excel functions the colour rules use, over one status cell on row 2. */
type Value = string | number | boolean;

const FUNCTIONS: Record<string, (...a: Value[]) => Value> = {
  AND: (...a) => a.every(Boolean),
  OR: (...a) => a.some(Boolean),
  NOT: (a) => !a,
  N: (a) => (typeof a === "number" ? a : 0),
  ISNUMBER: (a) => typeof a === "number",
  // FIND gives an error when absent; anything that is not a number will do.
  FIND: (needle, hay) => {
    const i = String(hay).indexOf(String(needle));
    return i < 0 ? "#VALUE!" : i + 1;
  },
  TRIM: (a) => String(a).replace(/ +/g, " ").replace(/^ | $/g, ""),
  LOWER: (a) => String(a).toLowerCase(),
  RIGHT: (a, n) => String(a).slice(-Number(n)),
  REPT: (a, n) => String(a).repeat(Number(n)),
  SUBSTITUTE: (a, from, to) => String(a).replaceAll(String(from), String(to)),
  CHAR: (n) => String.fromCharCode(Number(n)),
  ROW: () => 2,
};

const TOKEN = /\s*("(?:[^"]|"")*"|\$[A-Z]+\d+|[A-Z]+(?=\()|\d+|<>|[(),&=<>])/y;

export function evaluate(formula: string, cell: string): Value {
  const tokens: string[] = [];
  const source = formula.replace(/^=/, "");
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < source.length) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(source);
    if (!m) throw new Error(`Cannot read formula at ${source.slice(at)}`);
    tokens.push(m[1] as string);
  }
  let i = 0;
  const next = () => tokens[i++] as string;

  function primary(): Value {
    const t = next();
    if (t.startsWith('"')) return t.slice(1, -1).replace(/""/g, '"');
    if (t.startsWith("$")) return cell;
    if (/^\d/.test(t)) return Number(t);
    const fn = FUNCTIONS[t];
    if (!fn) throw new Error(`Unknown function ${t}`);
    next(); // "("
    const args: Value[] = [];
    while (tokens[i] !== ")") {
      args.push(expression());
      if (tokens[i] === ",") i++;
    }
    i++;
    return fn(...args);
  }

  function joined(): Value {
    let v = primary();
    while (tokens[i] === "&") {
      i++;
      v = String(v) + String(primary());
    }
    return v;
  }

  function expression(): Value {
    const left = joined();
    const op = tokens[i];
    if (op !== "=" && op !== "<>" && op !== "<" && op !== ">") return left;
    i++;
    const right = joined();
    if (op === "=") return left === right;
    if (op === "<>") return left !== right;
    return op === "<" ? left < right : left > right;
  }

  return expression();
}
