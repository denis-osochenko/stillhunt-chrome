import { TrackerError } from "@/errors";
import { previewOf } from "../ops/preview";
import { sideTabs } from "../ops/tabs";
import type { TrackerPreview } from "../types";
import type { Metadata } from "./api-types";
import { META_FIELDS } from "./api-types";
import { canEdit } from "./access";
import type { SheetsClient } from "./client";
import { pickMainSheet, quoteTitle, type BatchGetResponse } from "./mapping";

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
  return {
    ...previewOf(
      main.title,
      table,
      sideTabs(
        sheets.map((s) => s.properties),
        main,
      ),
    ),
    canEdit: await canEdit(client, spreadsheetId),
  };
}
