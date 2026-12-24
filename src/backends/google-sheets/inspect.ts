import { CATEGORIES_TITLE } from "@/tracker/categories";
import { mapHeader } from "@/tracker/columns";
import { TrackerError } from "@/errors";
import type { TrackerPreview } from "../types";
import type { Metadata } from "./api-types";
import { META_FIELDS } from "./api-types";
import { canEdit } from "./access";
import type { SheetsClient } from "./client";
import {
  findSheet,
  pickMainSheet,
  quoteTitle,
  type BatchGetResponse,
} from "./mapping";
import { SETTINGS_TITLE, STATUSES_TITLE } from "../ops/tabs";

const SIDE_TABS = [
  ["Statuses", STATUSES_TITLE],
  ["Categories", CATEGORIES_TITLE],
  ["Settings", SETTINGS_TITLE],
] as const;

/**
 * Describes what opening the spreadsheet as a tracker would add. Three reads
 * (metadata, the main tab's values, Drive edit rights), never a write.
 */
export async function inspectSpreadsheet(
  client: SheetsClient,
  spreadsheetId: string,
): Promise<TrackerPreview> {
  const path = `spreadsheets/${encodeURIComponent(spreadsheetId)}`;
  const meta = await client.get<Metadata>(path, { fields: META_FIELDS });
  const sheets = meta.sheets ?? [];
  const main = pickMainSheet(sheets)?.properties;
  if (main === undefined)
    throw new TrackerError("SchemaInvalid", "The spreadsheet has no sheets.");
  const resp = await client.get<BatchGetResponse>(`${path}/values:batchGet`, {
    ranges: [quoteTitle(main.title)],
    valueRenderOption: "UNFORMATTED_VALUE",
    dateTimeRenderOption: "SERIAL_NUMBER",
  });
  const table = resp.valueRanges?.[0]?.values ?? [];
  const { columns, missing } = mapHeader(table[0] ?? []);
  const dataRows = table
    .slice(1)
    .filter((row) => row.some((c) => String(c ?? "").trim() !== "")).length;
  const missingTabs = SIDE_TABS.filter(([, title]) => {
    const found = findSheet(sheets, title)?.properties;
    return found === undefined || found.sheetId === main.sheetId;
  }).map(([name]) => name);
  return {
    tab: main.title,
    isTracker: columns.Company !== undefined && columns.Title !== undefined,
    missingColumns: missing,
    missingTabs,
    dataRows,
    canEdit: await canEdit(client, spreadsheetId),
  };
}
