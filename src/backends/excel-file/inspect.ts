/**
 * The Excel-file preview (PRD §4.4): what opening a picked file as a tracker
 * would add. Reads only — nothing is written before "Use this file".
 */
import { mapHeader } from "@/tracker/columns";
import type { TrackerPreview } from "../types";
import { readError, unkeepableError } from "./errors";
import type { ExcelFile } from "./file";
import { formulaSideTabs, readWorkbook } from "./workbook";

const SIDE_TABS = [
  ["Statuses", "statuses"],
  ["Categories", "categories"],
  ["Settings", "settings"],
] as const;

/**
 * Describes what opening the file as a tracker would add. One read; a file
 * with content we cannot keep right (a formula on a side tab) is refused here
 * with the §4.4 message instead of being previewed.
 */
export async function inspectFile(file: ExcelFile): Promise<TrackerPreview> {
  let state: Awaited<ReturnType<typeof readWorkbook>>;
  try {
    state = await readWorkbook(await file.read());
  } catch (e) {
    throw readError(file.name, e);
  }
  const stray = formulaSideTabs(state.book, state.tabs);
  if (stray.length > 0) throw unkeepableError(file.name, stray.join(", "));
  const { columns, missing } = mapHeader(state.doc.tables.main[0] ?? []);
  const dataRows = state.doc.tables.main
    .slice(1)
    .filter((row) => row.some((c) => String(c ?? "").trim() !== "")).length;
  const missingTabs = SIDE_TABS.filter(
    ([, key]) => state.tabs[key] === undefined,
  ).map(([name]) => name);
  return {
    tab: state.tabs.main.title,
    isTracker: columns.Company !== undefined && columns.Title !== undefined,
    missingColumns: missing,
    missingTabs,
    dataRows,
    // The page asks for access in the click; a registered file is editable.
    canEdit: true,
  };
}
