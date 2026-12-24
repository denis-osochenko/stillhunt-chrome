/** Changes of the tracker's document written back into the workbook (excel LLD §4.3, §5). */
import { categoriesNamesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { mapHeader } from "@/tracker/columns";
import { localDateToSerial, toLocalDate } from "@/tracker/dates";
import { headerWidth } from "@/tracker/colors";
import type { Cell } from "@/tracker/parse";
import type { StatusMode } from "@/tracker/types";
import { TrackerError } from "@/errors";
import { moveRows } from "@/xlsx/move";
import { followLink } from "@/xlsx/hyperlinks";
import { isDateFormat } from "@/xlsx/num-format";
import type { RowMap } from "@/xlsx/row-map";
import type { Worksheet } from "@/xlsx/sheet";
import * as ops from "../ops/table-ops";
import type { TrackerDocument } from "../ops/table-ops";
import {
  colourRules,
  dropdown,
  DROPDOWN_END,
  fileVersion,
  styleHeader,
} from "./formatting";
import { COLOR_COLUMN, SIDE_TITLES, type Opened, type SideTab } from "./tables";

/** Longest text a cell can hold. */
const TEXT_MAX = 32_767;

const text = (c: Cell | undefined): string => String(c ?? "").trim();

/**
 * Writes a value into a cell, which keeps its style; a date gets a date format.
 * The cell's hyperlink follows the new text; `isLink` says the cell holds a
 * job's link, whatever its old text was.
 */
function writeValue(
  opened: Opened,
  sheet: Worksheet,
  row: number,
  col: number,
  value: Cell,
  isDate = false,
  isLink = false,
): void {
  const raw = value === null ? "" : String(value);
  if (raw.length > TEXT_MAX)
    throw new TrackerError(
      "SchemaInvalid",
      "That text is too long for a cell.",
    );
  const before = text(sheet.read(row, col)?.value);
  followLink(opened.wb.pkg, sheet, row, col, before, raw.trim(), isLink);
  const date = isDate ? toLocalDate(raw) : undefined;
  if (date !== undefined) {
    const { wb } = opened;
    const serial = localDateToSerial(date) - (wb.date1904 ? 1462 : 0);
    const style = sheet.style(row, col);
    sheet.setValue(row, col, serial);
    if (!isDateFormat(wb.styles.formatCode(style)))
      sheet.setStyle(row, col, wb.styles.withNumberFormat(style, "yyyy-mm-dd"));
  } else sheet.setValue(row, col, typeof value === "number" ? value : raw);
}

/** A change of main-tab rows, as the row operations report it. */
export interface RowChange {
  /** Edits of the rows as they stand before any sort (after an insert). */
  edits: ops.CellEdit[];
  inserted?: boolean;
  /** The sort to apply; null: none. */
  order: number[] | null;
}

/** Moves the rows, then writes the changed cells where their rows ended up. */
export function writeRows(opened: Opened, change: RowChange): RowMap {
  const map: RowMap = {
    inserted: change.inserted ?? false,
    order: change.order,
    jobEnd: opened.jobEnd,
  };
  moveRows(opened.wb, opened.main.name, map);
  const sheet = opened.wb.worksheet(opened.main);
  const link = mapHeader(opened.doc.tables.main[0] ?? []).columns.Link;
  for (const e of change.edits) {
    // rowIndex counts from the header, after the insert.
    const data = e.rowIndex - 1;
    const at = change.order?.indexOf(data) ?? -1;
    const row = (at >= 0 ? at : data) + 2;
    const { columnIndex: col, value, isDate } = e;
    writeValue(opened, sheet, row, col, value, isDate, col === link);
  }
  opened.wb.requestRecalc();
  return map;
}

/** Writes each cell of a side tab whose trimmed text changes, adding the tab when missing. */
export function writeSideTab(
  opened: Opened,
  tab: SideTab,
  after: Cell[][],
): void {
  const before = opened.doc.tables[tab];
  const changed: [number, number, Cell][] = [];
  after.forEach((row, r) => {
    const width = Math.max(row.length, before[r]?.length ?? 0);
    for (let c = 0; c < width; c++)
      if (text(row[c]) !== text(before[r]?.[c]))
        changed.push([r, c, row[c] ?? ""]);
  });
  let ref = opened.tabs[tab];
  if (ref && changed.length === 0) return;
  const added = ref === undefined;
  ref ??= opened.wb.addSheet(SIDE_TITLES[tab]);
  opened.tabs[tab] = ref;
  const sheet = opened.wb.worksheet(ref);
  for (const [r, c, value] of changed) {
    if (tab === "categories" && c === COLOR_COLUMN && r > 0) {
      // A colour is a fill; the cell's text is the user's.
      if (text(value) !== "")
        sheet.setStyle(
          r + 1,
          c,
          opened.wb.styles.withFill(sheet.style(r + 1, c), text(value)),
        );
    } else writeValue(opened, sheet, r + 1, c, value);
  }
  if (added) styleHeader(opened.wb, sheet, headerWidth(after[0] ?? []));
  opened.doc.tables[tab] = after;
  if (changed.length > 0) opened.wb.requestRecalc();
}

/** The Category dropdown of the Statuses tab. */
export function categoryDropdown(opened: Opened, add: boolean): void {
  const { statuses, categories } = opened.tabs;
  if (!statuses) return;
  dropdown(
    opened.wb.worksheet(statuses),
    1,
    DROPDOWN_END.statuses,
    {
      tab: categories?.name ?? SIDE_TITLES.categories,
      rows: opened.doc.tables.categories.length,
    },
    add,
  );
}

/** The Status dropdown, in single mode. */
export function statusDropdown(
  opened: Opened,
  statusCol: number,
  mode: StatusMode,
): void {
  if (mode !== "single") return;
  dropdown(
    opened.wb.worksheet(opened.main),
    statusCol,
    DROPDOWN_END.main,
    {
      tab: opened.tabs.statuses?.name ?? SIDE_TITLES.statuses,
      rows: opened.doc.tables.statuses.length,
    },
    true,
  );
}

/** Writes new header cells and the side tabs `next` adds or fills. */
export function writeSchema(opened: Opened, next: TrackerDocument): void {
  const sheet = opened.wb.worksheet(opened.main);
  const before = opened.doc.tables.main[0] ?? [];
  (next.tables.main[0] ?? []).forEach((cell, i) => {
    if (text(cell) !== text(before[i])) writeValue(opened, sheet, 1, i, cell);
  });
  opened.doc.tables.main[0] = next.tables.main[0] ?? [];
  const newLabels = ops.isBlankTable(opened.doc.tables.statuses);
  // Categories first: the other tabs' dropdowns point at it.
  const categories = ops.isBlankTable(opened.doc.tables.categories)
    ? seededCategories(next.tables.categories)
    : next.tables.categories;
  writeSideTab(opened, "categories", categories);
  writeSideTab(opened, "statuses", next.tables.statuses);
  writeSideTab(opened, "settings", next.tables.settings);
  if (newLabels) categoryDropdown(opened, true);
}

/** A seeded Categories tab holds names and meanings; its colours are fills. */
function seededCategories(seed: Cell[][]): Cell[][] {
  if (ops.isBlankTable(seed)) return seed;
  return categoriesNamesTable().map((row, i) =>
    i === 0
      ? row
      : [row[0] ?? "", SEED_CATEGORIES[i - 1]?.color ?? "", row[2] ?? ""],
  );
}

/**
 * The formatting pass (as `ops.ensureFormatting`): seeds blank side tabs,
 * replaces our colour rules, keeps our dropdowns and writes the version.
 */
export function format(opened: Opened): void {
  const next = ops.ensureFormatting(opened.doc); // SchemaInvalid without a Status column
  const { schema } = ops.parseDocument(ops.withSeedTabs(opened.doc));
  const statusCol = schema.columns.Status as number;
  const header = opened.doc.tables.main[0] ?? [];
  const seeded = ops.withSeedTabs(opened.doc).tables;
  const version = fileVersion(schema, statusCol, header);
  const settings = next.tables.settings.map((r) =>
    String(r[0]) === "Formatting version" ? [r[0] as Cell, version] : r,
  );
  writeSchema(opened, {
    ...next,
    tables: { ...seeded, main: opened.doc.tables.main, settings },
  });
  colourRules(
    opened.wb,
    opened.wb.worksheet(opened.main),
    schema,
    statusCol,
    headerWidth(header),
  );
  statusDropdown(opened, statusCol, schema.statusMode);
  categoryDropdown(opened, false);
  opened.doc = { ...opened.doc, tables: { ...opened.doc.tables, settings } };
}

/** Whether a load has a formatting pass to run (excel LLD §5). */
export function needsFormatting(opened: Opened): boolean {
  const { columns } = mapHeader(opened.doc.tables.main[0] ?? []);
  if (columns.Status === undefined) return false;
  const { tables } = opened.doc;
  if (
    [tables.statuses, tables.categories, tables.settings].some(ops.isBlankTable)
  )
    return true;
  const { schema } = ops.parseDocument(opened.doc);
  const stored = tables.settings.find(
    (r) => text(r[0]).toLowerCase() === "formatting version",
  );
  return (
    text(stored?.[1]) !==
    fileVersion(schema, columns.Status, tables.main[0] ?? [])
  );
}
