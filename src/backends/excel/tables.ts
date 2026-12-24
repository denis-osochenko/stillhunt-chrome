/** A workbook read as the tracker's document (excel LLD §4.3, §5). */
import { fold } from "@/tracker/keys";
import { mapHeader } from "@/tracker/columns";
import { columnNames } from "@/tracker/column-names";
import type { Cell } from "@/tracker/parse";
import type { CellRead } from "@/xlsx/cells";
import { formatNumber } from "@/xlsx/num-format";
import type { SheetRef, Workbook } from "@/xlsx/workbook";
import { DATE_COLUMNS, type TrackerDocument } from "../ops/table-ops";

export type SideTab = "statuses" | "categories" | "settings";

export const MAIN_TITLE = "Tracker";
export const SIDE_TITLES: Record<SideTab, string> = {
  statuses: "Statuses",
  categories: "Categories",
  settings: "Settings",
};
export const SIDE_TABS = Object.keys(SIDE_TITLES) as SideTab[];

/** Column B of the Categories tab: the colour is its fill, never its text. */
export const COLOR_COLUMN = 1;

export interface Opened {
  wb: Workbook;
  main: SheetRef;
  tabs: Partial<Record<SideTab, SheetRef>>;
  doc: TrackerDocument;
  /** The last row with a job's company, title, status or date; 1 without jobs. */
  jobEnd: number;
}

const text = (c: Cell | undefined): string => String(c ?? "").trim();

/** Rows of values up to the last one that holds anything. */
function table(grid: CellRead[][]): Cell[][] {
  const out: Cell[][] = [];
  let last = 0;
  for (let r = 0; r < grid.length; r++) {
    const row = Array.from(grid[r] ?? [], (c) => c?.value ?? "");
    while (row.length > 0 && row[row.length - 1] === "") row.pop();
    out.push(row);
    if (row.length > 0) last = r + 1;
  }
  out.length = last;
  return out;
}

function tabsOf(wb: Workbook): Pick<Opened, "main" | "tabs"> {
  const sheets = wb.sheets;
  const named = (title: string): SheetRef | undefined =>
    sheets.find((s) => s.kind === "worksheet" && fold(s.name) === fold(title));
  const main =
    named(MAIN_TITLE) ??
    sheets.find((s) => s.kind === "worksheet") ??
    (sheets[0] as SheetRef);
  const tabs: Opened["tabs"] = {};
  for (const tab of SIDE_TABS) {
    const found = named(SIDE_TITLES[tab]);
    if (found && found.path !== main.path) tabs[tab] = found;
  }
  return { main, tabs };
}

/**
 * A tab that could not be added: its name is a side tab's, but it cannot be
 * that side tab, being the job table or no worksheet. As a phrase for the
 * refusal; null when every missing side tab can be added.
 */
export function takenTabName({
  wb,
  main,
  tabs,
}: Pick<Opened, "wb" | "main" | "tabs">): string | null {
  for (const tab of SIDE_TABS) {
    if (tabs[tab]) continue;
    const holder = wb.sheets.find(
      (s) => fold(s.name) === fold(SIDE_TITLES[tab]),
    );
    if (!holder) continue;
    const what = holder.path === main.path ? "a job table" : "a chart or macro";
    return `${what} on a tab named “${holder.name}”`;
  }
  return null;
}

interface MainTab {
  main: Cell[][];
  formulas: Set<string>;
  typed: Map<string, string>;
}

/**
 * The main tab: dates as the tracker counts them, the formula cells, and the
 * shown text of numbers and booleans in the user's columns (board HLD §8.3).
 */
function readMain(wb: Workbook, ref: SheetRef): MainTab {
  const sheet = wb.worksheet(ref);
  const grid = sheet.grid();
  const main = table(grid);
  const header = main[0] ?? [];
  const { columns } = mapHeader(header);
  const dates = new Set(DATE_COLUMNS.map((c) => columns[c]));
  const standard = new Set(Object.values(columns));
  const user = new Set(
    [...columnNames(header).values()].filter((i) => !standard.has(i)),
  );
  const offset = wb.date1904 ? 1462 : 0;
  const formulas = new Set<string>();
  const typed = new Map<string, string>();
  grid.forEach((cells, r) => {
    cells.forEach((cell, c) => {
      const key = `${r}:${c}`;
      if (cell.formula) formulas.add(key);
      const row = main[r];
      if (r === 0 || row === undefined || c >= row.length) return;
      const v = cell.value;
      if (dates.has(c)) {
        if (typeof v === "number") row[c] = v + offset;
        // A date stored as text may carry a time.
        else if (typeof v === "string")
          row[c] = v.replace(/^(\d{4}-\d{2}-\d{2})T.*$/, "$1");
      }
      if (!user.has(c)) return;
      if (typeof v === "number")
        typed.set(
          key,
          formatNumber(v, wb.styles.formatCode(cell.style), wb.date1904),
        );
      else if (typeof v === "boolean") typed.set(key, v ? "TRUE" : "FALSE");
    });
  });
  return { main, formulas, typed };
}

/** The Categories tab with each colour taken from the cell's fill. */
function readCategories(wb: Workbook, ref: SheetRef): Cell[][] {
  const sheet = wb.worksheet(ref);
  const out = table(sheet.grid());
  for (let r = 1; r < out.length; r++) {
    const row = out[r] as Cell[];
    if (text(row[0]) === "") continue;
    while (row.length <= COLOR_COLUMN) row.push("");
    row[COLOR_COLUMN] =
      wb.styles.fillColour(sheet.style(r + 1, COLOR_COLUMN)) ?? "";
  }
  return out;
}

function lastJobRow(main: Cell[][]): number {
  const { columns } = mapHeader(main[0] ?? []);
  const cols = (["Company", "Title", "Status", "Updated on"] as const)
    .map((c) => columns[c])
    .filter((i): i is number => i !== undefined);
  for (let r = main.length - 1; r > 0; r--)
    if (cols.some((c) => text(main[r]?.[c]) !== "")) return r + 1;
  return 1;
}

export function readDocument(wb: Workbook): Opened {
  const { main, tabs } = tabsOf(wb);
  const read = (tab: SideTab): Cell[][] => {
    const ref = tabs[tab];
    if (!ref) return [];
    return tab === "categories"
      ? readCategories(wb, ref)
      : table(wb.worksheet(ref).grid());
  };
  const tracker = readMain(wb, main);
  return {
    wb,
    main,
    tabs,
    jobEnd: lastJobRow(tracker.main),
    doc: {
      tables: {
        main: tracker.main,
        statuses: read("statuses"),
        categories: read("categories"),
        settings: read("settings"),
      },
      rules: [],
      formulas: tracker.formulas,
      typed: tracker.typed,
    },
  };
}
