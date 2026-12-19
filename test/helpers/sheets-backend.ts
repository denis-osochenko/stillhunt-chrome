import { expect, vi } from "vitest";
import { createFakeSheetsApi } from "../fakes/fake-sheets-api";
import { must } from "./must";
import { SheetsBackend } from "@/backends/google-sheets/backend";
import { SheetsClient } from "@/backends/google-sheets/client";
import {
  CATEGORY_VALIDATION_RANGE,
  STATUS_VALIDATION_RANGE,
} from "@/backends/google-sheets/format-requests";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { TrackerError } from "@/errors";
import { SEED_LABELS } from "@/tracker/labels";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import type { TrackerTables } from "@/tracker/parse";
import type { StatusMode } from "@/tracker/types";

export const TODAY = "2026-11-19";

export function clientFor(fetchFn: typeof fetch, tokens: string[] = ["tok"]) {
  let i = 0;
  const token = vi.fn<(interactive: false) => Promise<string>>(async () =>
    must(tokens[Math.min(i++, tokens.length - 1)]),
  );
  const dropToken = vi.fn<(t: string) => Promise<void>>(async () => {});
  const client = new SheetsClient({
    token,
    dropToken,
    fetch: fetchFn,
    sleep: async () => {},
    random: () => 0,
  });
  return { client, token, dropToken };
}

export const HEADER = [...STANDARD_COLUMNS];
export const STATUS_COL = STANDARD_COLUMNS.indexOf("Status");

export function seedTables(mode: StatusMode = "single"): TrackerTables {
  return {
    main: [
      HEADER,
      // Sorted: Saved before Applied.
      ["Globex", "Designer", "", "Saved", "", 46083, "", ""],
      ["Acme", "Engineer", "", "Applied", 46082, 46082, "", ""],
    ],
    statuses: statusesTable([...SEED_LABELS]),
    settings: settingsTable({ statusMode: mode }),
  };
}

export function setup(
  tables: TrackerTables = seedTables(),
  opts: Parameters<typeof createFakeSheetsApi>[1] = {},
  backendOpts: { formatOnLoad?: boolean; sortOnLoad?: boolean } = {
    formatOnLoad: false,
  },
) {
  const api = createFakeSheetsApi(tables, opts);
  const c = clientFor(api.fetch);
  const backend = new SheetsBackend(c.client, api.spreadsheetId, {
    today: () => TODAY,
    ...backendOpts,
  });
  return { api, backend, ...c };
}

export const D2_RULE = {
  condition: {
    type: "ONE_OF_RANGE",
    values: [{ userEnteredValue: STATUS_VALIDATION_RANGE }],
  },
  showCustomUi: true,
};

export const CATEGORY_RULE = {
  condition: {
    type: "ONE_OF_RANGE",
    values: [{ userEnteredValue: CATEGORY_VALIDATION_RANGE }],
  },
  showCustomUi: true,
};

export const FILLS = ["#B6D7A8", "#FFF2CC", null, "#D9EAD3", "#E8EAED"];

export async function rejection(p: Promise<unknown>): Promise<TrackerError> {
  const e = await p.then(
    () => undefined,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(TrackerError);
  return e as TrackerError;
}
