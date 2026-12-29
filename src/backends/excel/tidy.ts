/** What every read puts in place in a tracker file (excel LLD §4, Tidying on load). */
import { categoriesNamesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { formattingVersion, headerWidth } from "@/tracker/colors";
import type { Cell } from "@/tracker/parse";
import { sortOrder } from "@/tracker/sort";
import { parseSettings } from "@/tracker/tabs";
import {
  isBlankTable,
  seededSettings,
  upsertSetting,
} from "../ops/settings-ops";
import * as ops from "../ops/table-ops";
import type { TrackerDocument } from "../ops/table-ops";
import {
  documentOf,
  findTabs,
  lastJobRow,
  SIDE_TITLES,
  type SideTab,
  type TrackerTabs,
} from "./document";
import { rowMove, writeTable } from "./edit";
import {
  applyLayout,
  layoutInPlace,
  paintCategories,
  styleHeader,
} from "./layout";
import { checkKept } from "./ooxml/checks";
import { moveRows, stretchFilter } from "./ooxml/moves";
import { Workbook } from "./ooxml/workbook";

/** A tracker file opened for one read or one change; thrown away afterwards. */
export interface OpenTracker {
  wb: Workbook;
  tabs: TrackerTabs;
  doc: TrackerDocument;
  /** 1-based; 1 when there is no job. */
  lastJob: number;
}

export function viewOf(wb: Workbook): OpenTracker {
  const tabs = findTabs(wb);
  const doc = documentOf(tabs);
  return { wb, tabs, doc, lastJob: lastJobRow(doc.tables.main) };
}

/** Throws FileProblem for a file that cannot be read, or that holds what cannot be kept (excel HLD §3 X3). */
export async function openTracker(bytes: Uint8Array): Promise<OpenTracker> {
  const t = viewOf(await Workbook.open(bytes));
  checkKept(t.wb, t.tabs.main, t.lastJob);
  return t;
}

/** Sort order of the job rows, null when they are in order; blank tabs count as seeded. */
export function orderOf(doc: TrackerDocument): number[] | null {
  const { schema } = ops.parseDocument(ops.withSeedTabs(doc));
  return sortOrder(
    doc.tables.main,
    schema.columns,
    schema.labels,
    schema.categories,
  );
}

/** Puts `table` into a side tab, which is created when missing; answers whether anything changed. */
export function writeSideTab(
  t: OpenTracker,
  tab: SideTab,
  table: Cell[][],
): boolean {
  const before = t.doc.tables[tab];
  const fresh = isBlankTable(before);
  const sheet = (t.tabs[tab] ??= t.wb.addSheet(SIDE_TITLES[tab]));
  const changed = writeTable(sheet, before, table);
  if (fresh && changed) styleHeader(sheet, 0, table[0]?.length ?? 0);
  t.doc = { ...t.doc, tables: { ...t.doc.tables, [tab]: table } };
  return changed;
}

function seedSideTabs(t: OpenTracker): boolean {
  const { statuses, categories, settings } = t.doc.tables;
  const seeded = ops.withSeedTabs(t.doc).tables;
  if (isBlankTable(statuses)) writeSideTab(t, "statuses", seeded.statuses);
  if (isBlankTable(categories)) {
    writeSideTab(t, "categories", categoriesNamesTable());
    if (t.tabs.categories) paintCategories(t.tabs.categories, SEED_CATEGORIES);
    // The colours are fills; the tables hold them as text.
    t.doc.tables.categories = seeded.categories;
  }
  if (isBlankTable(settings)) writeSideTab(t, "settings", seededSettings());
  return [statuses, categories, settings].some(isBlankTable);
}

/** Adds the standard columns that are missing, at the right. */
function addColumns(t: OpenTracker): boolean {
  const { main } = ops.ensureSchema(t.doc).tables;
  const from = ops.appendColumnIndex(t.doc.tables.main);
  if (!writeTable(t.tabs.main, t.doc.tables.main, main)) return false;
  styleHeader(t.tabs.main, from, main[0]?.length ?? from);
  t.doc = { ...t.doc, tables: { ...t.doc.tables, main } };
  return true;
}

function layOut(t: OpenTracker): boolean {
  const { schema } = ops.parseDocument(t.doc);
  const { statuses, categories } = t.tabs;
  const statusColumn = schema.columns.Status;
  if (statusColumn === undefined || !statuses || !categories) return false;
  const width = headerWidth(t.doc.tables.main[0] ?? []);
  const layout = { ...schema, statusColumn, width };
  const sheets = { main: t.tabs.main, statuses, categories };
  const version = formattingVersion(
    schema.labels,
    statusColumn,
    schema.categories,
    width,
  );
  const { settings } = t.doc.tables;
  const current = parseSettings(settings).formattingVersion === version;
  if (current && layoutInPlace(t.wb, sheets, layout)) return false;
  applyLayout(t.wb, sheets, layout);
  writeSideTab(
    t,
    "settings",
    upsertSetting(settings, "Formatting version", version),
  );
  return true;
}

/** Adds what a file lacks to be a tracker: standard columns and the side tabs. Answers whether anything was missing. */
export function addMissing(t: OpenTracker): boolean {
  const added = addColumns(t);
  const seeded = seedSideTabs(t);
  return added || seeded;
}

/**
 * Puts the workbook in order; answers whether anything was out of place. The
 * document of `t` is not sorted along: read the saved file again.
 * Throws SchemaInvalid, changing nothing, when there is no header row.
 */
export function tidy(t: OpenTracker, opts?: { sortOnly?: boolean }): boolean {
  ops.parseDocument(t.doc);
  const sortOnly = opts?.sortOnly === true;
  const seeded = !sortOnly && seedSideTabs(t);
  const laidOut = !sortOnly && layOut(t);
  const stretched = !sortOnly && stretchFilter(t.wb, t.tabs.main, t.lastJob);
  const move = rowMove(t.tabs.main.title, t.lastJob, orderOf(t.doc));
  if (move) moveRows(t.wb, t.tabs.main, move);
  return seeded || laidOut || stretched || move !== null;
}
