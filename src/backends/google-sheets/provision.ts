import { SEED_LABELS } from "@/tracker/labels";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { DETAILS_TITLE } from "@/tracker/details";
import { SEED_SETTINGS } from "@/tracker/settings";
import { settingsTable } from "@/tracker/tabs";
import type { StatusMode } from "@/tracker/types";
import type { SheetsClient } from "./client";
import type { CreateResponse } from "./api-types";
import { detailColumnsRequest } from "./details";
import { findSheet, pickMainSheet, STATUSES_TITLE } from "./mapping";
import {
  categoryValidationRequest,
  statusValidationRequest,
} from "./format-requests";
import { createSpreadsheetBody } from "./requests";

export const DRIVE_FILES = "https://www.googleapis.com/drive/v3/files/";

/** Moves a file out of My Drive root into a folder (drive.file scope: the folder was picked). */
export async function moveToFolder(
  client: SheetsClient,
  fileId: string,
  folderId: string,
): Promise<void> {
  await client.patch(
    DRIVE_FILES + encodeURIComponent(fileId),
    { addParents: folderId, removeParents: "root", fields: "id" },
    {},
  );
}

/**
 * spreadsheets.create with Tracker, Statuses, Categories, Settings and My details.
 * Then the Category dropdown on Statuses, the text format on My details and, in
 * single mode, the Status dropdown (D2); history mode gets no Status dropdown.
 */
export async function createSheetsTracker(
  client: SheetsClient,
  opts: { title: string; statusMode: StatusMode },
): Promise<{ spreadsheetId: string; name: string }> {
  const res = await client.post<CreateResponse>(
    "spreadsheets",
    createSpreadsheetBody(
      opts.title,
      SEED_LABELS,
      settingsTable({ statusMode: opts.statusMode, ...SEED_SETTINGS }),
    ),
  );
  const sheets = res.sheets ?? [];
  const main = pickMainSheet(sheets)?.properties;
  const statuses = findSheet(sheets, STATUSES_TITLE)?.properties;
  const batches: object[][] = [];
  if (statuses !== undefined)
    batches.push([categoryValidationRequest(statuses.sheetId)]);
  const details = findSheet(sheets, DETAILS_TITLE)?.properties;
  if (details !== undefined)
    batches.push([detailColumnsRequest(details.sheetId)]);
  if (opts.statusMode === "single" && main !== undefined)
    batches.push([
      statusValidationRequest(
        main.sheetId,
        STANDARD_COLUMNS.indexOf("Status"),
        true,
      ),
    ]);
  // Best effort, one batch each: the spreadsheet exists now, so a failure here
  // must neither lose its id nor drop the other batches. ensureFormatting adds
  // the Status dropdown later.
  for (const requests of batches) {
    try {
      await client.post(
        `spreadsheets/${encodeURIComponent(res.spreadsheetId)}:batchUpdate`,
        { requests },
      );
    } catch (e) {
      console.warn(
        "Could not add the dropdowns and formats to the new tracker",
        e,
      );
    }
  }
  return {
    spreadsheetId: res.spreadsheetId,
    name: res.properties?.title ?? opts.title,
  };
}
