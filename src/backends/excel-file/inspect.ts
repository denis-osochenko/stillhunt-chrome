import { tabNames, readDocument } from "./document";
import { SIDE_TITLES } from "./side-tabs";
import type { Workbook } from "../ooxml/workbook";
import type { TrackerPreview } from "../types";
import { mapHeader } from "@/tracker/columns";

const TAB_WORDS = {
  statuses: "Statuses",
  categories: "Categories",
  settings: "Settings",
} as const;

/** What opening the workbook as a tracker would add (excel LLD §7.1). */
export function inspectWorkbook(wb: Workbook): TrackerPreview {
  const { main, tabs } = tabNames(wb);
  const table = readDocument(wb).doc.tables.main;
  const { columns, missing } = mapHeader(table[0] ?? []);
  return {
    tab: main,
    isTracker: columns.Company !== undefined && columns.Title !== undefined,
    missingColumns: missing,
    missingTabs: (Object.keys(SIDE_TITLES) as (keyof typeof TAB_WORDS)[])
      .filter((side) => tabs[side] === undefined)
      .map((side) => TAB_WORDS[side]),
    dataRows: table
      .slice(1)
      .filter((row) => row.some((c) => String(c ?? "").trim() !== "")).length,
    canEdit: true,
  };
}
