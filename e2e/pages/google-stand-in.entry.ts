/**
 * Runs inside the extension's service worker (bundled and evaluated there by GoogleStandIn): the unit
 * tests' in-memory Sheets fake answers `fetch`, and `chrome.identity.getAuthToken` gives a token.
 */
import {
  createFakeSheetsApi,
  type FakeSheetsApi,
} from "../../test/fakes/sheets/api";
import { STANDARD_COLUMNS } from "../../src/tracker/columns";
import { SEED_LABELS } from "../../src/tracker/labels";
import type { Cell } from "../../src/tracker/parse";
import { settingsTable, statusesTable } from "../../src/tracker/tabs";

interface WorkerGlobal {
  fetch: typeof fetch;
  chrome: { identity: { getAuthToken: unknown } };
  googleStandIn?: FakeSheetsApi;
}

/** Puts the stand-in in place with an empty tracker, and a My details tab when `details` is given. Returns the spreadsheet's id. */
export function install(details?: Cell[][]): string {
  const api = createFakeSheetsApi({
    main: [[...STANDARD_COLUMNS]],
    statuses: statusesTable([...SEED_LABELS]),
    settings: settingsTable({ statusMode: "single" }),
    ...(details !== undefined && { details }),
  });
  const scope = globalThis as unknown as WorkerGlobal;
  scope.fetch = api.fetch;
  scope.chrome.identity.getAuthToken = async () => ({
    token: "stand-in-token",
    grantedScopes: [],
  });
  scope.googleStandIn = api;
  return api.spreadsheetId;
}
