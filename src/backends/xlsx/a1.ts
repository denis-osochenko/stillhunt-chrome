// A1 references, with 1-based rows and columns.

export interface Area {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}
export const MAX_ROW = 1048576;
export const MAX_COL = 16384;

export function columnName(col: number): string {
  let name = "";
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

export function columnNumber(name: string): number {
  let n = 0;
  for (const letter of name.toUpperCase())
    n = n * 26 + letter.charCodeAt(0) - 64;
  return n;
}

export function cellName(row: number, col: number): string {
  return `${columnName(col)}${row}`;
}

/** One end of a reference: a cell, a column or a row. */
function parseEnd(
  text: string,
): { row: number | null; col: number | null } | null {
  const m = /^([A-Z]{0,3})([0-9]{0,7})$/i.exec(text);
  if (!m || text === "") return null;
  const col = m[1] ? columnNumber(m[1]) : null;
  const row = m[2] ? Number(m[2]) : null;
  if (col !== null && col > MAX_COL) return null;
  if (row !== null && (row < 1 || row > MAX_ROW)) return null;
  return { row, col };
}

export function parseCell(ref: string): { row: number; col: number } | null {
  const end = parseEnd(ref.replaceAll("$", ""));
  if (!end || end.row === null || end.col === null) return null;
  return { row: end.row, col: end.col };
}

/** "B2", "B2:C9", "3:5" and "B:C" (full extents), ignoring $. */
export function parseArea(ref: string): Area | null {
  const parts = ref.replaceAll("$", "").split(":");
  if (parts.length > 2) return null;
  const [first = "", second] = parts;
  const a = parseEnd(first);
  const b = second === undefined ? a : parseEnd(second);
  if (!a || !b) return null;
  if ((a.row === null) !== (b.row === null)) return null;
  if ((a.col === null) !== (b.col === null)) return null;
  // A lone row or column number is not a reference.
  if (parts.length === 1 && (a.row === null || a.col === null)) return null;
  const rows = [a.row ?? 1, b.row ?? MAX_ROW];
  const cols = [a.col ?? 1, b.col ?? MAX_COL];
  return {
    r1: Math.min(...rows),
    c1: Math.min(...cols),
    r2: Math.max(...rows),
    c2: Math.max(...cols),
  };
}

/** "B2" for one cell; whole rows and columns by their corner cells, as Excel writes areas ("A1:C1048576"). */
export function areaName({ r1, c1, r2, c2 }: Area): string {
  const first = cellName(r1, c1);
  return r1 === r2 && c1 === c2 ? first : `${first}:${cellName(r2, c2)}`;
}

/** Space separated. Throws on an area it cannot read: leaving it out would lose it from the file. */
export function parseSqref(s: string): Area[] {
  return s
    .split(/\s+/)
    .filter(Boolean)
    .map((ref) => {
      const area = parseArea(ref);
      if (!area) throw new Error(`Not a cell area: ${ref}`);
      return area;
    });
}

export function sqrefName(areas: readonly Area[]): string {
  return areas.map(areaName).join(" ");
}

/** The rows of a sorted set as runs: [2,3,7] -> [[2,3],[7,7]]. */
export function runs(rows: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const row of rows) {
    const last = out.at(-1);
    if (last && row <= last[1] + 1) last[1] = row;
    else out.push([row, row]);
  }
  return out;
}
