import { expect, vi } from "vitest";
import type { ContractFactory } from "../contracts/backend/harness";
import { createFakeSheetsApi } from "../fakes/sheets/api";
import { must } from "./must";
import { SheetsBackend } from "@/backends/google-sheets/backend";
import { SheetsClient } from "@/backends/google-sheets/client";
import {
  CATEGORY_VALIDATION_RANGE,
  STATUS_VALIDATION_RANGE,
} from "@/backends/google-sheets/format-requests";
import { normalizeHex } from "@/tracker/categories";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { TrackerError } from "@/errors";
import { isOurFormula } from "@/tracker/formulas";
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

/** The Google Sheets backend over the fake API, for the shared backend contracts. */
export const sheetsContract: ContractFactory = async (seed) => {
  const api = createFakeSheetsApi(seed.tables, {
    ...(seed.userRules ? { userRules: seed.userRules } : {}),
    ...(seed.ourRules ? { ourRules: seed.ourRules } : {}),
  });
  // Colours live in the fills: paint them from the seed's colour text.
  seed.tables.categories?.forEach((row, i) => {
    const hex = i > 0 ? normalizeHex(String(row[1] ?? "")) : null;
    if (hex !== null) api.setFill("Categories", i, 1, hex);
  });
  for (const key of seed.formulas ?? []) {
    const [r, c] = key.split(":").map(Number);
    api.setFormula(r as number, c as number, "=A1&B1");
  }
  const { client } = clientFor(api.fetch);
  // Formatting on load is tested beside the backend; sorting on load is part of the contract.
  const backend = new SheetsBackend(client, api.spreadsheetId, {
    today: () => seed.today,
    formatOnLoad: false,
    sortOnLoad: true,
  });
  return {
    backend,
    // Colour text is never stored: show each fill as the hex a text backend would hold.
    read: async () => {
      const t = api.tables();
      if (t.categories === undefined) return t;
      const fills = api.fills("Categories", 1);
      return {
        ...t,
        categories: t.categories.map((row, i) =>
          i === 0 ? row : [row[0] ?? "", fills[i - 1] ?? "", row[2] ?? ""],
        ),
      };
    },
    readRules: async () => {
      const formulas = api.rules().map((r) => r.formula);
      return {
        ours: formulas.filter(isOurFormula).length,
        user: formulas.filter((f) => !isOurFormula(f)),
      };
    },
  };
};
