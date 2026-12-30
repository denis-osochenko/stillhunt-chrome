/** Evaluates the few functions the colour rules use, as Excel does. */
type Value = string | number | boolean;

const FUNCTIONS: Record<string, (...a: Value[]) => Value> = {
  AND: (...a) => a.every(Boolean),
  OR: (...a) => a.some(Boolean),
  NOT: (a) => !a,
  N: (a) => (typeof a === "number" ? a : 0),
  LOWER: (a) => String(a).toLowerCase(),
  TRIM: (a) => String(a).replace(/ +/g, " ").replace(/^ | $/g, ""),
  CHAR: (a) => String.fromCharCode(Number(a)),
  REPT: (a, n) => String(a).repeat(Number(n)),
  RIGHT: (a, n) => String(a).slice(-Number(n)),
  SUBSTITUTE: (a, from, to) =>
    String(a).replaceAll(String(from), () => String(to)),
  /** -1 stands for the error Excel gives. */
  FIND: (what, text) => {
    const i = String(text).indexOf(String(what));
    return i < 0 ? NaN : i + 1;
  },
  ISNUMBER: (a) => typeof a === "number" && !Number.isNaN(a),
};

/** The value of `formula` in a cell of `row`, with `cell` as the text of its only reference. */
export function evaluate(formula: string, cell: string, row = 2): Value {
  let i = 0;
  const fail = (): never => {
    throw new Error(`formula at ${formula.slice(i, i + 40)}`);
  };
  const eat = (s: string): boolean => {
    if (!formula.startsWith(s, i)) return false;
    i += s.length;
    return true;
  };
  function primary(): Value {
    if (eat('"')) {
      let out = "";
      for (;;) {
        const end = formula.indexOf('"', i);
        if (end < 0) return fail();
        out += formula.slice(i, end);
        i = end + 1;
        if (!eat('"')) return out;
        out += '"';
      }
    }
    const number = /^\d+/.exec(formula.slice(i, i + 12))?.[0];
    if (number !== undefined) {
      i += number.length;
      return Number(number);
    }
    const ref = /^\$[A-Z]+1\b/.exec(formula.slice(i, i + 12))?.[0];
    if (ref !== undefined) {
      i += ref.length;
      return cell;
    }
    const name = /^[A-Z]+(?=\()/.exec(formula.slice(i, i + 20))?.[0];
    if (name === undefined) return fail();
    i += name.length + 1;
    if (name === "ROW") {
      if (!eat(")")) fail();
      return row;
    }
    const args: Value[] = [];
    if (!eat(")"))
      do args.push(comparison());
      while (eat(",") || (!eat(")") && fail()));
    return (FUNCTIONS[name] ?? fail)(...args);
  }
  function joined(): Value {
    let left = primary();
    while (eat("&")) left = String(left) + String(primary());
    return left;
  }
  function comparison(): Value {
    const left = joined();
    if (eat("<>")) return left !== joined();
    if (eat("=")) return left === joined();
    if (eat(">")) return left > joined();
    if (eat("<")) return left < joined();
    return left;
  }
  const out = comparison();
  return i === formula.length ? out : fail();
}
