import { TrackerError } from "../errors";
import {
  SheetsBackend,
  createSheetsTracker,
  moveToFolder,
} from "../backends/google-sheets/backend";
import type { SheetsClient } from "../backends/google-sheets/client";
import { canEdit } from "../backends/google-sheets/access";
import { inspectSpreadsheet } from "../backends/google-sheets/inspect";
import { readBackendConfig, type BackendConfig } from "./backend-config";
import type { BackendFactory, BackendHandle } from "./types";

function build(
  client: SheetsClient,
  config: BackendConfig,
  readOnly = false,
): BackendHandle {
  if (!config.sheetId)
    throw new TrackerError("NotConfigured", "Could not open the tracker.");
  return {
    backend: new SheetsBackend(
      client,
      config.sheetId,
      readOnly ? { formatOnLoad: false } : undefined,
    ),
    kind: "google-sheets",
    source: { id: config.sheetId, name: config.sheetName ?? "" },
  };
}

/**
 * The Google Sheets backend factory. Keeps one handle per stored config so the
 * backend's metadata cache and view-only memory live as long as the config.
 */
export function createBackendFactory(deps: {
  client: SheetsClient;
}): BackendFactory {
  const { client } = deps;
  let cached: { key: string; handle: BackendHandle } | undefined;
  return {
    async current(opts) {
      const readOnly = opts?.readOnly === true;
      const config = await readBackendConfig();
      if (config === null) return null;
      const key = JSON.stringify({ config, readOnly });
      if (cached?.key === key) return cached.handle;
      let handle: BackendHandle;
      try {
        handle = build(client, config, readOnly);
      } catch (e) {
        if (e instanceof TrackerError && e.code === "NotConfigured")
          return null; // incomplete stored config
        throw e;
      }
      cached = { key, handle };
      return handle;
    },
    forConfig: (config, opts) => build(client, config, opts?.readOnly === true),
    async create(opts) {
      const { spreadsheetId, name } = await createSheetsTracker(client, opts);
      return { type: "google-sheets", sheetId: spreadsheetId, sheetName: name };
    },
    async moveToFolder(config, folderId) {
      if (!config.sheetId)
        throw new TrackerError("NotConfigured", "Could not open the tracker.");
      await moveToFolder(client, config.sheetId, folderId);
    },
    // add-page HLD §4.2: Drive capabilities check for the add-page preview step.
    canEdit: (sheetId) => canEdit(client, sheetId),
    inspect: (fileId) => inspectSpreadsheet(client, fileId),
    invalidate() {
      cached = undefined;
    },
  };
}
