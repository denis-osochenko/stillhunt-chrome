/** What a read puts right: missing tabs, the row order, the colours and our dropdowns. */
import {
  CATEGORIES_TITLE,
  categoriesNamesTable,
  SEED_CATEGORIES,
} from "@/tracker/categories";
import { headerWidth, formattingVersion } from "@/tracker/colors";
import type { Cell } from "@/tracker/parse";
import { parseSettings } from "@/tracker/tabs";
import * as ops from "../ops/table-ops";
import { upsertSetting } from "../ops/settings-ops";
import type { TrackerDocument } from "../ops/table-ops";
import { sortOrder } from "@/tracker/sort";
import { lastJobRow, moveRows } from "./references";
import {
  addValidation,
  ourListRow,
  removeValidation,
  rulesUpToDate,
  validationAt,
  writeRules,
  type Wanted,
} from "./rules";
import type { Worksheet } from "./sheet";
import { element } from "./xml";
import {
  SETTINGS_TITLE,
  STATUSES_TITLE,
  type Workbook,
  type SheetEntry,
} from "./workbook";

export const HEADER_FILL = "#F1F3F4";
const SIDE = [
  ["statuses", STATUSES_TITLE, [24, 16]],
  ["categories", CATEGORIES_TITLE, [16, 10, 48]],
  ["settings", SETTINGS_TITLE, [30, 30]],
] as const;

const text = (c: Cell | undefined): string => String(c ?? "").trim();

/** Writes the cells whose trimmed text differs, so untouched cells and their formulas stay. */
export function writeTable(sheet: Worksheet, table: Cell[][], now: Cell[][]) {
  table.forEach((row, r) =>
    row.forEach((value, c) => {
      if (text(value) !== text(now[r]?.[c])) sheet.write(r + 1, c, value);
    }),
  );
}

/** Bold grey row 1 with a bottom border, frozen, and column widths. */
export function styleHeader(
  book: Workbook,
  sheet: Worksheet,
  width: number,
  widths: readonly number[],
): void {
  for (let c = 0; c < width; c++) {
    const cell = sheet.ensureCell(1, c);
    sheet.setStyle(
      cell,
      book.styles.derive(sheet.styleOf(cell), {
        bold: true,
        fill: HEADER_FILL,
        bottomBorder: true,
      }),
    );
  }
  const p = sheet.p;
  if (!sheet.part("sheetViews"))
    sheet.insert(
      element(`${p}sheetViews`, {}, [
        element(`${p}sheetView`, { workbookViewId: 0 }, [
          element(`${p}pane`, {
            ySplit: 1,
            topLeftCell: "A2",
            activePane: "bottomLeft",
            state: "frozen",
          }),
        ]),
      ]),
    );
  if (!sheet.part("cols"))
    sheet.insert(
      element(
        `${p}cols`,
        {},
        widths.map((w, i) =>
          element(`${p}col`, {
            min: i + 1,
            max: i + 1,
            width: w,
            customWidth: 1,
          }),
        ),
      ),
    );
}

/** Creates a side tab with its styled header; the Categories colours are fills. */
async function addSideTab(
  book: Workbook,
  title: string,
  table: Cell[][],
  widths: readonly number[],
): Promise<void> {
  const sheet = book.sheet(await book.addSheet(title));
  writeTable(sheet, table, []);
  styleHeader(book, sheet, table[0]?.length ?? 0, widths);
}

/** The seed's colours as fills on a Categories tab that was blank. */
function fillCategories(book: Workbook, sheet: Worksheet): void {
  SEED_CATEGORIES.forEach(({ color }, i) => {
    if (color === null) return;
    const cell = sheet.ensureCell(i + 2, 1);
    sheet.setStyle(
      cell,
      book.styles.derive(sheet.styleOf(cell), { fill: color }),
    );
  });
}

/**
 * Seeds side tabs that are missing or completely blank from `next`; true when
 * the workbook changed.
 */
export async function seedSideTabs(
  book: Workbook,
  doc: TrackerDocument,
): Promise<boolean> {
  const seeded = ops.ensureSchema(doc).tables;
  let changed = false;
  let statusesAdded = false;
  for (const [key, title, widths] of SIDE) {
    if (!ops.isBlankTable(doc.tables[key])) continue;
    const found = book.findSheet(title);
    if (found === book.main) continue;
    const table = key === "categories" ? categoriesNamesTable() : seeded[key];
    if (found) writeTable(book.sheet(found), table, []);
    else await addSideTab(book, title, table, widths);
    if (key === "categories")
      fillCategories(book, book.sheet(book.side(title) as SheetEntry));
    statusesAdded ||= key === "statuses" && !found;
    changed = true;
  }
  // The Category dropdown, on a Statuses tab created here.
  if (statusesAdded) {
    const statuses = book.side(STATUSES_TITLE);
    if (statuses) addValidation(book.sheet(statuses), 1, CATEGORIES_TITLE);
  }
  return changed;
}

/** The new order of the job rows, or null when they are in order. Rows below the last job stay put. */
export function orderOf(doc: TrackerDocument): number[] | null {
  const { schema } = ops.parseDocument(doc);
  const main = doc.tables.main;
  let last = main.length;
  const { Company, Title } = schema.columns;
  while (
    last > 1 &&
    text(main[last - 1]?.[Company as number]) === "" &&
    text(main[last - 1]?.[Title as number]) === ""
  )
    last--;
  return sortOrder(
    main.slice(0, last),
    schema.columns,
    schema.labels,
    schema.categories,
  );
}

/** Moves the job rows into `order`; returns where row `from` ended up. */
export async function sortRows(
  book: Workbook,
  order: number[] | null,
  from = 1,
): Promise<number> {
  if (!order) return from;
  const to = new Map<number, number>();
  order.forEach((old, at) => {
    if (old !== at) to.set(old + 2, at + 2);
  });
  await moveRows(book, { kind: "permute", to, last: lastJobRow(book) });
  return to.get(from) ?? from;
}

export function wantedRules(
  book: Workbook,
  doc: TrackerDocument,
): Wanted | null {
  const { schema } = ops.parseDocument(ops.withSeedTabs(doc));
  const statusCol = schema.columns.Status;
  if (statusCol === undefined) return null;
  return {
    labels: schema.labels,
    categories: schema.categories,
    statusCol,
    header: doc.tables.main[0] ?? [],
    last: lastJobRow(book),
  };
}

/**
 * Writes what is missing or stale of: the colour rules with the Formatting
 * version, the Status dropdown in single mode, and our Category dropdown that
 * drifted off row 2. True when the workbook changed.
 */
export function format(book: Workbook, doc: TrackerDocument): boolean {
  const wanted = wantedRules(book, doc);
  if (!wanted) return false;
  const sheet = book.sheet(book.main);
  let changed = false;
  if (!rulesUpToDate(sheet, book.styles, wanted)) {
    writeRules(sheet, book.styles, wanted);
    writeVersion(book, doc, wanted);
    changed = true;
  }
  if (parseSettings(doc.tables.settings).statusMode === "single")
    changed = statusDropdown(book, wanted.statusCol, "add") || changed;
  const statuses = book.side(STATUSES_TITLE);
  if (statuses) {
    const tab = book.sheet(statuses);
    const rule = validationAt(tab, 2, 1);
    const row = rule && ourListRow(rule, CATEGORIES_TITLE);
    if (rule && row !== null && row !== 2) {
      removeValidation(tab, rule);
      addValidation(tab, 1, CATEGORIES_TITLE);
      changed = true;
    }
  }
  return changed;
}

function writeVersion(
  book: Workbook,
  doc: TrackerDocument,
  wanted: Wanted,
): void {
  const settings = book.side(SETTINGS_TITLE);
  if (!settings) return;
  const version = formattingVersion(
    wanted.labels,
    wanted.statusCol,
    wanted.categories,
    headerWidth(wanted.header),
  );
  writeTable(
    book.sheet(settings),
    upsertSetting(doc.tables.settings, "Formatting version", version),
    doc.tables.settings,
  );
}

/** "add": where the column has none, or ours drifted. "remove": only ours. True when changed. */
export function statusDropdown(
  book: Workbook,
  statusCol: number,
  action: "add" | "remove",
): boolean {
  const sheet = book.sheet(book.main);
  const rule = validationAt(sheet, 2, statusCol);
  const row = rule && ourListRow(rule, STATUSES_TITLE);
  if (action === "remove") {
    if (!rule || row === null) return false;
    removeValidation(sheet, rule);
    return true;
  }
  if (rule && (row === null || row === 2)) return false;
  if (!book.side(STATUSES_TITLE)) return false;
  if (rule) removeValidation(sheet, rule);
  addValidation(sheet, statusCol, STATUSES_TITLE);
  return true;
}

/**
 * PRD §5: what every read of a compatible file puts right. True when the
 * workbook changed; a file with nothing out of place is left alone.
 */
export async function tidy(book: Workbook, formats = true): Promise<boolean> {
  let doc = book.document();
  let changed = await seedSideTabs(book, doc);
  if (changed) doc = book.document();
  const order = orderOf(doc);
  if (order) {
    await sortRows(book, order);
    doc = book.document();
    changed = true;
  }
  const wanted = formats && wantedRules(book, doc);
  if (wanted && !rulesUpToDate(book.sheet(book.main), book.styles, wanted)) {
    format(book, doc);
    changed = true;
  }
  return changed;
}
