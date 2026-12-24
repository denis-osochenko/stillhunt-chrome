/** Evaluates the few spreadsheet functions our colour rules use, as Excel and Google Sheets define them, so the formula text itself is tested. */
type Value = string | number | boolean | Error;

const TOKEN =
  /\s*(?:("(?:[^"]|"")*")|(\d+)|(\$?[A-Z]+\$?\d+)|([A-Z]+)(?=\()|(<>|[&=<>(),]))/y;

export function evaluate(
  formula: string,
  cell: { row: number; value: string },
): Value {
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < formula.length) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(formula);
    if (m === null)
      throw new Error(`cannot read "${formula.slice(at, at + 20)}"`);
    tokens.push(m[0].trim());
  }
  let i = 0;
  const take = (want: string): void => {
    if (tokens[i++] !== want) throw new Error(`expected ${want}`);
  };
  const text = (v: Value): string => {
    if (v instanceof Error) throw v;
    return typeof v === "boolean" ? String(v).toUpperCase() : String(v);
  };
  const FUNCTIONS: Record<string, (args: (() => Value)[]) => Value> = {
    AND: (a) => a.map((f) => f()).every((v) => v === true),
    OR: (a) => a.map((f) => f()).some((v) => v === true),
    NOT: ([a]) => a?.() !== true,
    N: ([a]) => (typeof a?.() === "number" ? (a() as number) : 0),
    ROW: () => cell.row,
    CHAR: ([a]) => String.fromCharCode(Number(a?.())),
    LOWER: ([a]) => text(a?.() ?? "").toLowerCase(),
    TRIM: ([a]) =>
      text(a?.() ?? "")
        .replace(/ +/g, " ")
        .replace(/^ | $/g, ""),
    REPT: ([a, n]) => text(a?.() ?? "").repeat(Number(n?.())),
    RIGHT: ([a, n]) => {
      const s = text(a?.() ?? "");
      return s.slice(Math.max(0, s.length - Number(n?.())));
    },
    SUBSTITUTE: ([a, from, to]) =>
      text(a?.() ?? "").replaceAll(text(from?.() ?? ""), text(to?.() ?? "")),
    FIND: ([a, b]) => {
      const at = text(b?.() ?? "").indexOf(text(a?.() ?? ""));
      return at < 0 ? new Error("#VALUE!") : at + 1;
    },
    ISNUMBER: ([a]) => typeof a?.() === "number",
  };
  const primary = (): Value => {
    const t = tokens[i++] ?? "";
    if (t.startsWith('"')) return t.slice(1, -1).replace(/""/g, '"');
    if (/^\d/.test(t)) return Number(t);
    if (/^\$?[A-Z]+\$?\d+$/.test(t)) return cell.value;
    if (t === "(") {
      const v = comparison();
      take(")");
      return v;
    }
    const fn = FUNCTIONS[t];
    if (fn === undefined) throw new Error(`unknown ${t}`);
    take("(");
    const args: Value[] = [];
    while (tokens[i] !== ")") {
      args.push(comparison());
      if (tokens[i] === ",") i++;
    }
    take(")");
    return fn(args.map((v) => () => v));
  };
  const joined = (): Value => {
    let v = primary();
    while (tokens[i] === "&") {
      i++;
      v = text(v) + text(primary());
    }
    return v;
  };
  const comparison = (): Value => {
    const a = joined();
    const op = tokens[i] ?? "";
    if (!["=", "<>", "<", ">"].includes(op)) return a;
    i++;
    const b = joined();
    // Both programs compare text without case.
    const key = (v: Value): string | number =>
      typeof v === "number" ? v : text(v).toLowerCase();
    if (op === "=") return key(a) === key(b);
    if (op === "<>") return key(a) !== key(b);
    return op === "<" ? key(a) < key(b) : key(a) > key(b);
  };
  const result = comparison();
  if (i !== tokens.length) throw new Error("text after the formula");
  return result;
}
