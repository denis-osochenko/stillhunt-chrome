// A workbook as the tracker document the shared ops work on (Excel HLD §5).
import { TrackerError } from "@/errors";
import { CATEGORIES_TITLE } from "@/tracker/categories";
import { mapHeader } from "@/tracker/columns";
import type { Cell } from "@/tracker/parse";
import { MAIN_TITLE, SETTINGS_TITLE, STATUSES_TITLE } from "@/tracker/tabs";
import type { StandardColumn } from "@/tracker/types";
import { typedCells } from "../ops/formula-cells";
import { DATE_COLUMNS, type TrackerDocument } from "../ops/table-ops";
import { incompatibility } from "../xlsx/compat";
import { formulaRefs } from "../xlsx/formula-refs";
import { formatNumber } from "../xlsx/num-format";
import { PackageError } from "../xlsx/package";
import { FIRST_JOB } from "../xlsx/row-map";
import type { FormulaCell, Sheet } from "../xlsx/sheet";
import { sameName, Workbook } from "../xlsx/workbook";
import { TooLargeError, XmlError } from "../xlsx/xml";
import { Unusable } from "./problems";

export const SIDE_TITLES = {
  statuses: STATUSES_TITLE,
  categories: CATEGORIES_TITLE,
  settings: SETTINGS_TITLE,
} as const;
export type SideTab = keyof typeof SIDE_TITLES;

export interface Tracker {
  book: Workbook;
  main: Sheet;
  side: Partial<Record<SideTab, Sheet>>;
  /** The last row that holds a job; 1 without jobs. What stands below stays below. */
  last: number;
  doc: TrackerDocument;
}

const text = (c: Cell | undefined): string => String(c ?? "").trim();

/** The first bytes of the container Office puts an encrypted workbook in; old .xls files use it too. */
const OLE = [0xd0, 0xcf, 0x11, 0xe0];
const ENCRYPTED = [..."EncryptedPackage"].flatMap((c) => [c.charCodeAt(0), 0]);

function includes(bytes: Uint8Array, wanted: readonly number[]): boolean {
  const first = wanted[0] as number;
  for (
    let at = bytes.indexOf(first);
    at !== -1;
    at = bytes.indexOf(first, at + 1)
  )
    if (wanted.every((b, i) => bytes[at + i] === b)) return true;
  return false;
}

/** Throws Unusable for bytes that are no workbook. */
export async function openWorkbook(bytes: Uint8Array): Promise<Workbook> {
  try {
    return await Workbook.open(bytes);
  } catch (e) {
    if (OLE.every((b, i) => bytes[i] === b) && includes(bytes, ENCRYPTED))
      throw new Unusable("password");
    throw contentError(e);
  }
}

/**
 * An error met while working on a workbook. Its parts are read when they are
 * needed, so damage in one can show late; whatever else goes wrong is a file we
 * cannot use either (Excel PRD §3: one answer to every file problem).
 */
export function contentError(e: unknown): TrackerError | Unusable {
  if (e instanceof TrackerError || e instanceof Unusable) return e;
  if (e instanceof TooLargeError)
    return new Unusable("contains", "too many cells");
  if (!(e instanceof PackageError || e instanceof XmlError))
    console.warn("Could not work on the tracker file", e);
  return new Unusable("unreadable");
}

/** The tab named like ours, else the first one that is not a side tab. */
function pickTabs(book: Workbook): Pick<Tracker, "main" | "side"> {
  const tabs = book.tabs();
  const sheets = tabs.filter((t) => t.isWorksheet);
  const titles = Object.entries(SIDE_TITLES) as [SideTab, string][];
  const isSide = (name: string): boolean =>
    titles.some(([, title]) => sameName(name, title));
  const main =
    sheets.find((t) => sameName(t.name, MAIN_TITLE)) ??
    sheets.find((t) => !isSide(t.name)) ??
    sheets[0];
  if (!main) throw new Unusable("unreadable");
  const side: Tracker["side"] = {};
  for (const [key, title] of titles) {
    const tab = tabs.find((t) => t !== main && sameName(t.name, title));
    if (tab && !tab.isWorksheet)
      throw new Unusable("contains", `a chart tab named “${tab.name}”`);
    if (tab) side[key] = book.sheet(tab);
  }
  return { main: book.sheet(main), side };
}

/** A formula over several rows of the main tab, such as a total. */
const sumsUp = (f: FormulaCell, main: Sheet): boolean =>
  formulaRefs(f.text).some(
    ({ sheet, area, range }) =>
      (sheet === null || sameName(sheet, main.name)) &&
      (area.r1 === null ||
        ((area.r1 !== area.r2 || (range && area.c1 === area.c2)) &&
          area.r1 < f.row)),
  );

/**
 * The last job row. Below it can stand totals: rows with a formula over the
 * jobs that have no status, no dates, and not both a company and a title.
 */
function lastJob(
  main: Sheet,
  table: readonly Cell[][],
  formulas: readonly FormulaCell[],
): number {
  const { columns } = mapHeader(table[0] ?? []);
  const byRow = new Map<number, FormulaCell[]>();
  for (const f of formulas)
    if (sumsUp(f, main)) byRow.set(f.row, [...(byRow.get(f.row) ?? []), f]);
  for (let row = table.length; row >= FIRST_JOB; row--) {
    const totals = byRow.get(row) ?? [];
    /** Text of a cell that is not itself a total. */
    const has = (name: StandardColumn): boolean => {
      const col = columns[name];
      return (
        col !== undefined &&
        text(table[row - 1]?.[col]) !== "" &&
        !totals.some((f) => f.col - 1 === col)
      );
    };
    const names = [has("Company"), has("Title")].filter(Boolean).length;
    if (names === 2 || (names === 1 && totals.length === 0)) return row;
    if ((["Status", ...DATE_COLUMNS] as const).some(has)) return row;
  }
  return FIRST_JOB - 1;
}

/** Colours of the Categories tab are the fills of column B; its text is never used. White counts as none. */
function withFills(book: Workbook, sheet: Sheet, table: Cell[][]): Cell[][] {
  return table.map((row, i) => {
    if (i === 0 || row.every((c) => text(c) === "")) return row;
    const fill = book.styles.fill(sheet.style(i + 1, 2));
    const next = [...row];
    while (next.length < 2) next.push(null);
    next[1] = fill === null || fill === "#FFFFFF" ? "" : fill;
    return next;
  });
}

/** Reads the tabs. Throws Unusable when the workbook holds something a save could not keep. */
export function readTracker(book: Workbook, check = true): Tracker {
  const { main, side } = pickTabs(book);
  const all = main.table();
  const formulas = main.formulas();
  const last = lastJob(main, all, formulas);
  if (check) {
    const what = incompatibility(book, main, last);
    if (what !== null) throw new Unusable("contains", what);
  }

  const table = all.slice(0, last);
  if (book.dateOffset !== 0) {
    const { columns } = mapHeader(table[0] ?? []);
    for (const name of DATE_COLUMNS) {
      const col = columns[name];
      if (col === undefined) continue;
      for (const row of table) {
        const v = row[col];
        if (typeof v === "number") row[col] = v + book.dateOffset;
      }
    }
  }
  const typed = typedCells(table);
  for (const key of typed.keys()) {
    const [r = 0, c = 0] = key.split(":").map(Number);
    const v = table[r]?.[c];
    if (typeof v === "boolean") typed.set(key, v ? "TRUE" : "FALSE");
    if (typeof v !== "number") continue;
    const style = main.style(r + 1, c + 1);
    const shown = book.styles.isDate(style) ? v + book.dateOffset : v;
    typed.set(key, formatNumber(shown, book.styles.formatCode(style)));
  }
  return {
    book,
    main,
    side,
    last,
    doc: {
      tables: {
        main: table,
        statuses: side.statuses?.table() ?? [],
        settings: side.settings?.table() ?? [],
        categories: side.categories
          ? withFills(book, side.categories, side.categories.table())
          : [],
      },
      rules: [],
      formulas: new Set(
        formulas
          .filter((f) => f.row <= last)
          .map((f) => `${f.row - 1}:${f.col - 1}`),
      ),
      typed,
    },
  };
}
