import { TrackerError } from "@/errors";
import type { BackendProvider } from "@/backends/types";
import { canEdit } from "./access";
import { SheetsBackend, createSheetsTracker, moveToFolder } from "./backend";
import type { SheetsClient } from "./client";
import { inspectSpreadsheet } from "./inspect";

/** The Google Sheets backend: one Sheets client behind the provider interface. */
export function googleSheetsProvider(client: SheetsClient): BackendProvider {
  return {
    type: "google-sheets",
    build(config, opts) {
      if (!config.id)
        throw new TrackerError("NotConfigured", "Could not open the tracker.");
      return new SheetsBackend(
        client,
        config.id,
        opts?.readOnly === true ? { formatOnLoad: false } : undefined,
      );
    },
    async create(opts) {
      const { spreadsheetId, name } = await createSheetsTracker(client, opts);
      return { type: "google-sheets", id: spreadsheetId, name };
    },
    inspect: (id) => inspectSpreadsheet(client, id),
    canEdit: (id) => canEdit(client, id),
    moveToFolder: (id, folderId) => moveToFolder(client, id, folderId),
  };
}
