// A1 cell addresses. Columns are 0-based, rows 1-based.

export function columnName(col: number): string {
  let n = col + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function columnNumber(name: string): number {
  let n = 0;
  for (const c of name.toUpperCase()) n = n * 26 + c.charCodeAt(0) - 64;
  return n - 1;
}

export interface CellRef {
  /** Null in a whole-row reference. */
  col: number | null;
  /** Null in a whole-column reference. */
  row: number | null;
  colAbs: boolean;
  rowAbs: boolean;
}

const CELL = /^(\$?)([A-Za-z]{1,3})?(\$?)(\d+)?$/;

export function parseCell(text: string): CellRef {
  const m = CELL.exec(text);
  const col = m?.[2];
  // A lone `$5` is an absolute row, not an absolute column.
  return {
    col: col === undefined ? null : columnNumber(col),
    row: m?.[4] === undefined ? null : Number(m[4]),
    colAbs: col !== undefined && m?.[1] === "$",
    rowAbs: m?.[3] === "$" || (col === undefined && m?.[1] === "$"),
  };
}

export const cellText = (c: CellRef): string =>
  `${c.col === null ? "" : `${c.colAbs ? "$" : ""}${columnName(c.col)}`}${
    c.row === null ? "" : `${c.rowAbs ? "$" : ""}${c.row}`
  }`;

export const address = (row: number, col: number): string =>
  `${columnName(col)}${row}`;

export interface Area {
  rows: [number, number];
  cols: [number, number];
}

/** `A1` or `A1:B2`; a whole column or row runs to the format's limits. */
export function parseArea(text: string): Area {
  const [a = "", b = a] = text.split(":");
  const from = parseCell(a);
  const to = parseCell(b);
  const span = (x: number | null, y: number | null, all: [number, number]) =>
    x === null || y === null
      ? all
      : ([Math.min(x, y), Math.max(x, y)] as [number, number]);
  return {
    rows: span(from.row, to.row, [1, 1048576]),
    cols: span(from.col, to.col, [0, 16383]),
  };
}

export const areaText = (a: Area): string => {
  const from = address(a.rows[0], a.cols[0]);
  const to = address(a.rows[1], a.cols[1]);
  return from === to ? from : `${from}:${to}`;
};
