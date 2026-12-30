/** Works out the few functions our colour rules use, the way Excel and Google Sheets do. */
type Value = string | number | boolean;
class NoMatch extends Error {}

const MAX_TEXT = 32_767;
const text = (v: Value): string => {
  if (String(v).length > MAX_TEXT) throw new Error("text too long");
  return String(v);
};

const FUNCTIONS: Record<string, (...a: Value[]) => Value> = {
  AND: (...a) => a.every(Boolean),
  OR: (...a) => a.some(Boolean),
  NOT: (a) => !a,
  N: (a) => (typeof a === "number" ? a : 0),
  CHAR: (a) => String.fromCharCode(Number(a)),
  LOWER: (a = "") => text(a).toLowerCase(),
  TRIM: (a = "") => text(a).replace(/ +/g, " ").replace(/^ | $/g, ""),
  REPT: (a = "", n = 0) => text(a).repeat(Number(n)),
  RIGHT: (a = "", n = 1) => (Number(n) === 0 ? "" : text(a).slice(-Number(n))),
  SUBSTITUTE: (a = "", from = "", to = "") =>
    text(text(a).split(text(from)).join(text(to))),
  FIND: (what = "", within = "") => {
    const i = text(within).indexOf(text(what));
    if (i < 0) throw new NoMatch();
    return i + 1;
  },
};

/** The value of `formula` for a rule on row `row`, where `$X1` is `cell`. */
export function evaluate(formula: string, cell: string, row = 2): Value {
  const tokens =
    formula.match(/"(?:[^"]|"")*"|<>|[A-Z]+(?=\()|\$[A-Z]+1\b|\d+|./g) ?? [];
  let at = 0;
  const take = (expected: string): void => {
    if (tokens[at++] !== expected)
      throw new Error(`expected ${expected} before token ${at}`);
  };
  const call = (name: string): Value => {
    take("(");
    if (name === "ISNUMBER") {
      const start = at;
      try {
        const found = typeof comparison() === "number";
        take(")");
        return found;
      } catch (e) {
        if (!(e instanceof NoMatch)) throw e;
        at = start;
        for (let depth = 1; depth > 0; at++)
          depth += tokens[at] === "(" ? 1 : tokens[at] === ")" ? -1 : 0;
        return false;
      }
    }
    const args: Value[] = [];
    while (tokens[at] !== ")") {
      args.push(comparison());
      if (tokens[at] === ",") at++;
    }
    take(")");
    if (name === "ROW") return row;
    const fn = FUNCTIONS[name];
    if (fn === undefined) throw new Error(`no function ${name}`);
    return fn(...args);
  };
  const operand = (): Value => {
    const t = tokens[at++] ?? "";
    if (t.startsWith('"')) return t.slice(1, -1).replace(/""/g, '"');
    if (t.startsWith("$")) return cell;
    return /^\d/.test(t) ? Number(t) : call(t);
  };
  const joined = (): Value => {
    let v = operand();
    while (tokens[at] === "&") {
      at++;
      v = text(v) + text(operand());
    }
    return v;
  };
  const comparison = (): Value => {
    const a = joined();
    const op = tokens[at] ?? "";
    if (!["=", "<>", "<", ">"].includes(op)) return a;
    at++;
    const b = joined();
    if (op === "=") return a === b;
    if (op === "<>") return a !== b;
    return op === "<" ? a < b : a > b;
  };
  const value = comparison();
  if (at !== tokens.length) throw new Error(`text left after token ${at}`);
  return value;
}
