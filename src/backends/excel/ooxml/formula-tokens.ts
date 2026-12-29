/** Splits an Excel formula into the cell references and everything else (excel LLD §4, Rows). */

export const MAX_ROW = 1048576;
export const MAX_COL = 16384;

export interface ColPart {
  readonly abs: boolean;
  readonly letters: string;
}
export interface RowPart {
  readonly abs: boolean;
  readonly row: number;
}
/** A cell has both parts, the end of a column range only `col`, of a row range only `row`. */
export interface RefEnd {
  readonly col?: ColPart;
  readonly row?: RowPart;
}

/** `none`: what follows `#REF!`, so it is on no sheet. `external`: another workbook. */
export type Sheet =
  | { readonly kind: "home" }
  | { readonly kind: "local"; readonly name: string }
  | { readonly kind: "external" }
  | { readonly kind: "none" };

export interface TextToken {
  readonly kind: "text";
  readonly text: string;
}
export interface RefToken {
  readonly kind: "ref";
  readonly text: string;
  readonly sheet: Sheet;
  /** One end for a single cell, two for a range. */
  readonly ends: readonly [RefEnd] | readonly [RefEnd, RefEnd];
}

export interface Formula {
  readonly tokens: readonly (TextToken | RefToken)[];
  /** Something could not be read: an open quote or bracket, a stray `!`. */
  readonly broken: boolean;
  /** A reference over several sheets, `Sheet1:Sheet3!B5`. */
  readonly spansSheets: boolean;
  /** A `:` that does not join two plain references, as in `A2:INDEX(A:A,5)`. */
  readonly strayColon: boolean;
  /** The sheets of this workbook the formula names. */
  readonly named: readonly string[];
}

export function columnIndex(letters: string): number {
  let n = 0;
  for (const c of letters.toUpperCase()) n = n * 26 + c.charCodeAt(0) - 64;
  return n - 1;
}

export function columnLetters(index: number): string {
  let letters = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return letters;
}

const isColumn = (letters: string) => columnIndex(letters) < MAX_COL;
const isRow = (row: number) => row >= 1 && row <= MAX_ROW;

export function cellEnd(word: string): RefEnd | null {
  const m = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(word);
  if (!m) return null;
  const [, colAbs, letters = "", rowAbs, digits] = m;
  const row = Number(digits);
  if (!isColumn(letters) || !isRow(row)) return null;
  return {
    col: { abs: colAbs === "$", letters },
    row: { abs: rowAbs === "$", row },
  };
}

function columnEnd(word: string): RefEnd | null {
  const m = /^(\$?)([A-Za-z]{1,3})$/.exec(word);
  const letters = m?.[2];
  if (!m || !letters || !isColumn(letters)) return null;
  return { col: { abs: m[1] === "$", letters } };
}

function rowEnd(word: string): RefEnd | null {
  const m = /^(\$?)(\d+)$/.exec(word);
  if (!m || !isRow(Number(m[2]))) return null;
  return { row: { abs: m[1] === "$", row: Number(m[2]) } };
}

// Everything that is not a delimiter, so that sheet and defined names in any script stay whole.
const WORD = /[^ \t\r\n+\-*/^&=<>%,;(){}:!"'#[\]@]+/y;
const STRING = /"(?:[^"]|"")*"/y;
const QUOTED = /'((?:[^']|'')*)'!/y;
const ERROR =
  /#(?:REF!|N\/A|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!|SPILL!|CALC!|GETTING_DATA|FIELD!|BLOCKED!|CONNECT!|BUSY!|UNKNOWN!|PYTHON!|EXTERNAL!)/iy;
/** What follows `[1]` when the brackets name another workbook. */
const EXTERNAL_TAIL =
  /(?:[^ \t\r\n+\-*/^&=<>%,;(){}:!"'#[\]@]*:)?[^ \t\r\n+\-*/^&=<>%,;(){}:!"'#[\]@]*!/y;

function matchAt(re: RegExp, s: string, at: number): RegExpExecArray | null {
  re.lastIndex = at;
  return re.exec(s);
}

/** The index after the `]` that closes the `[` at `at`; `'` escapes the next character. */
function closingBracket(s: string, at: number): number | null {
  let depth = 0;
  for (let i = at; i < s.length; i++) {
    if (s[i] === "'") i++;
    else if (s[i] === "[") depth++;
    else if (s[i] === "]" && --depth === 0) return i + 1;
  }
  return null;
}

function quotedSheet(name: string): Sheet | "span" {
  // None of these can be in a sheet's name, so this is a path or a workbook.
  if (/[\\/[\]|]/.test(name)) return { kind: "external" };
  if (name.includes(":")) return "span";
  return { kind: "local", name };
}

export function tokenize(formula: string): Formula {
  const tokens: (TextToken | RefToken)[] = [];
  const named: string[] = [];
  let broken = false;
  let spansSheets = false;
  let strayColon = false;
  /** The sheet prefix just read; it belongs to the next token only. */
  let prefix: Sheet | null = null;
  let i = 0;

  const text = (end: number) => {
    tokens.push({ kind: "text", text: formula.slice(i, end) });
    i = end;
  };
  const qualify = (end: number, sheet: Sheet | "span") => {
    if (sheet === "span") spansSheets = true;
    else if (sheet.kind === "local") named.push(sheet.name);
    text(end);
    prefix = sheet === "span" ? { kind: "none" } : sheet;
  };
  const ref = (end: number, sheet: Sheet, ends: RefToken["ends"]) => {
    tokens.push({ kind: "ref", text: formula.slice(i, end), sheet, ends });
    i = end;
  };

  /** The second end of a range that starts before `colon`, when it is a plain one. */
  const secondEnd = (colon: number, read: (word: string) => RefEnd | null) => {
    if (formula[colon] !== ":") return null;
    const word = matchAt(WORD, formula, colon + 1)?.[0];
    if (!word) return null;
    const end = colon + 1 + word.length;
    if (/^[!([]/.test(formula.slice(end, end + 1))) return null;
    const found = read(word);
    return found && { found, end };
  };

  const word = (value: string, sheet: Sheet, qualified: boolean) => {
    const end = i + value.length;
    const next = formula[end];
    if (next === "!") return qualify(end + 1, { kind: "local", name: value });
    if (next === ":" && !qualified) {
      const other = matchAt(WORD, formula, end + 1)?.[0];
      const bang = end + 1 + (other?.length ?? 0);
      if (other && formula[bang] === "!") return qualify(bang + 1, "span");
    }
    // A function or a table, however much it looks like a cell: LOG10(.
    if (next === "(" || next === "[") return text(end);
    const cell = cellEnd(value);
    if (cell) {
      const second = secondEnd(end, cellEnd);
      return second
        ? ref(second.end, sheet, [cell, second.found])
        : ref(end, sheet, [cell]);
    }
    for (const read of [columnEnd, rowEnd]) {
      const first = read(value);
      const second = first && secondEnd(end, read);
      if (first && second) return ref(second.end, sheet, [first, second.found]);
    }
    text(end);
  };

  while (i < formula.length) {
    const c = formula[i] as string;
    const qualified: boolean = prefix !== null;
    const sheet: Sheet = prefix ?? { kind: "home" };
    prefix = null;
    const found = matchAt(WORD, formula, i)?.[0];
    if (found) {
      word(found, sheet, qualified);
      continue;
    }
    // A prefix must be followed by what it qualifies.
    if (qualified && c !== "#" && c !== "[") broken = true;

    if (c === '"') {
      const m = matchAt(STRING, formula, i);
      if (!m) broken = true;
      text(m ? i + m[0].length : formula.length);
    } else if (c === "'") {
      const m = matchAt(QUOTED, formula, i);
      if (!m) {
        broken = true;
        text(formula.length);
      } else {
        const name = (m[1] as string).replaceAll("''", "'");
        qualify(i + m[0].length, quotedSheet(name));
      }
    } else if (c === "[") {
      const end = closingBracket(formula, i);
      const tail = end === null ? null : matchAt(EXTERNAL_TAIL, formula, end);
      if (end === null) broken = true;
      if (end !== null && tail)
        qualify(end + tail[0].length, { kind: "external" });
      else text(end ?? formula.length);
    } else if (c === "#") {
      const error = matchAt(ERROR, formula, i)?.[0];
      const end = i + (error?.length ?? 1);
      text(end);
      // `#REF!A1` is a cell of a sheet that is gone.
      if (error?.toUpperCase() === "#REF!" && matchAt(WORD, formula, end))
        prefix = { kind: "none" };
    } else {
      if (c === "!" || c === "]") broken = true;
      if (c === ":") strayColon = true;
      text(i + 1);
    }
  }
  if (prefix !== null) broken = true;
  return { tokens, broken, spansSheets, strayColon, named };
}
