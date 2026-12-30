/**
 * Shared types, constants and tolerant helpers of the backend contract suite
 * (HLD §6.3). Assertions on storage go through `read()` and the tolerant
 * helpers below, so a backend may store dates as serial numbers and blanks as
 * '' / null / missing trailing cells.
 */
import { expect } from "vitest";
import { categoriesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { toLocalDate } from "@/tracker/dates";
import { rowKey } from "@/tracker/keys";
import { SEED_LABELS } from "@/tracker/labels";
import type { Cell, TrackerTables } from "@/tracker/parse";
import type { NewRow } from "@/tracker/rows";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import type { LocalDate, RowRef } from "@/tracker/types";
import { TrackerError, type TrackerErrorCode } from "@/errors";
import type { TrackerBackend } from "@/backends/types";

export interface ContractSeed {
  /** Initial stored tables; `statuses`/`settings` absent means empty or missing. */
  tables: TrackerTables;
  /** Formatting rules that are not ours (formula or description), in order. */
  userRules?: string[];
  /**
   * Stale rules of ours (formulas carrying the marker) left by an older version.
   * `ensureFormatting` must replace them; adapters store them like any rule.
   */
  ourRules?: string[];
  /** The backend's "today" must return this. */
  today: LocalDate;
  /** "rowIndex:columnIndex" (0-based, header row 0) of main-tab cells that hold a formula in the sheet. */
  formulas?: string[];
}

export interface ContractHarness {
  backend: TrackerBackend;
  /** Raw stored tables, re-read from storage. */
  read: () => Promise<TrackerTables>;
  /** Stored formatting rules. */
  readRules: () => Promise<{ ours: number; user: string[] }>;
  /** Every operation also puts order, colours and the formatting version right (excel HLD §4.3). */
  tidies?: true;
  /** What a file without Company and Title is refused with; default SchemaInvalid. */
  noColumns?: TrackerErrorCode;
}

export type ContractFactory = (seed: ContractSeed) => Promise<ContractHarness>;

export const CONTRACT_TODAY: LocalDate = "2026-03-15";

/** A rule of ours from an older formatting version (marker, always false). */
export const STALE_OUR_RULE = '=AND(N("stillhunt:v1")=0,ROW()<1)';

// ---- tolerant storage helpers ----

export function cellText(c: Cell | undefined): string {
  return String(c ?? "").trim();
}

/** Cells as trimmed text, trailing blank cells and trailing blank rows dropped. */
export function normTable(t: Cell[][] | undefined): string[][] {
  const out = (t ?? []).map((r) => {
    const row = r.map(cellText);
    while (row.length > 0 && row[row.length - 1] === "") row.pop();
    return row;
  });
  while (out.length > 0 && (out[out.length - 1] ?? []).length === 0) out.pop();
  return out;
}

export function normTables(t: TrackerTables): {
  main: string[][];
  statuses: string[][];
  settings: string[][];
  categories: string[][];
  /** null: the tab is missing, which is not the same as blank. */
  details: string[][] | null;
} {
  return {
    main: normTable(t.main),
    statuses: normTable(t.statuses),
    settings: normTable(t.settings),
    categories: normTable(t.categories),
    details: t.details === undefined ? null : normTable(t.details),
  };
}

/** `normTables`; of a backend that tidies, without the formatting version it may have written. */
export async function stored(
  h: ContractHarness,
): Promise<ReturnType<typeof normTables>> {
  const t = normTables(await h.read());
  return h.tidies
    ? {
        ...t,
        settings: t.settings.filter((r) => r[0] !== "Formatting version"),
      }
    : t;
}

/** Main as text with its dates as LocalDate, however they are stored. */
export function mainWithDates(t: TrackerTables): string[][] {
  const dates = ["Added on", "Updated on"].map((c) => colIndex(t, c));
  return normTable(
    t.main.map((row, r) =>
      row.map((c, i) =>
        r > 0 && dates.includes(i) ? (toLocalDate(c) ?? c) : c,
      ),
    ),
  );
}

export function colIndex(t: TrackerTables, name: string): number {
  return (t.main[0] ?? []).findIndex(
    (c) => cellText(c).toLowerCase() === name.toLowerCase(),
  );
}

/** Trimmed text at a 1-based sheet row in the main table, by header name ('' if absent). */
export function cellAt(
  t: TrackerTables,
  rowNumber: number,
  column: string,
): string {
  const i = colIndex(t, column);
  return i < 0 ? "" : cellText(t.main[rowNumber - 1]?.[i]);
}

/** Date cell as LocalDate (accepts serial numbers and ISO strings). */
export function dateAt(
  t: TrackerTables,
  rowNumber: number,
  column: string,
): LocalDate | undefined {
  const i = colIndex(t, column);
  return i < 0 ? undefined : toLocalDate(t.main[rowNumber - 1]?.[i] ?? null);
}

/** Settings value by key, case-insensitive ('' if absent). */
export function settingAt(t: TrackerTables, key: string): string {
  const row = (t.settings ?? []).find(
    (r) => cellText(r[0]).toLowerCase() === key.toLowerCase(),
  );
  return cellText(row?.[1]);
}

export async function expectTrackerError(
  p: Promise<unknown>,
  code: TrackerErrorCode,
): Promise<TrackerError> {
  let caught: unknown;
  try {
    await p;
  } catch (e) {
    caught = e;
  }
  expect(caught, `expected TrackerError ${code}`).toBeInstanceOf(TrackerError);
  expect((caught as TrackerError).code).toBe(code);
  return caught as TrackerError;
}

// ---- seed data ----

export const HEADER = [
  "Company",
  "Title",
  "Status",
  "Added on",
  "Updated on",
  "Notes",
  "Referral",
];

export function baseTables(): TrackerTables {
  return {
    main: [
      [...HEADER],
      // Already sorted: Saved, Applied, In progress (Categories order).
      ["Globex", "Designer", "Saved", "", "2026-03-02", "", ""],
      ["Acme", "Engineer", "Applied", "2026-03-01", "2026-03-01", "n1", "Bob"],
      [
        "Initech",
        "Analyst",
        "Tech interview",
        "2026-02-01",
        "2026-03-05",
        "",
        "Ann",
      ],
    ],
    statuses: statusesTable(SEED_LABELS),
    categories: categoriesTable(SEED_CATEGORIES),
    settings: settingsTable({ statusMode: "single" }),
  };
}

export function historyTables(): TrackerTables {
  return {
    ...baseTables(),
    settings: settingsTable({ statusMode: "history" }),
  };
}

export const ref = (
  company: string,
  title: string,
  rowNumber: number,
): RowRef => ({
  key: rowKey(company, title),
  rowNumber,
});

export const NEW_ROW: NewRow = {
  company: "Umbrella",
  title: "Researcher",
  status: "Saved",
  updatedOn: CONTRACT_TODAY,
  notes: "fresh",
};

// ---- shared set-up ----

export interface ContractCtx {
  /** Seeds a harness with `tables` and optional rules. */
  setup: (
    tables?: TrackerTables,
    rules?: {
      userRules?: string[];
      ourRules?: string[];
      formulas?: string[];
    },
  ) => Promise<ContractHarness>;
  /** Runs `p`, expects `code`, and checks storage and rules did not change. */
  expectRefused: (
    h: ContractHarness,
    p: () => Promise<unknown>,
    code: TrackerErrorCode,
  ) => Promise<TrackerError>;
}

export function createCtx(make: ContractFactory): ContractCtx {
  const setup = (
    tables: TrackerTables = baseTables(),
    rules: {
      userRules?: string[];
      ourRules?: string[];
      formulas?: string[];
    } = {},
  ): Promise<ContractHarness> =>
    make({
      tables,
      today: CONTRACT_TODAY,
      ...(rules.formulas ? { formulas: rules.formulas } : {}),
      ...(rules.userRules ? { userRules: rules.userRules } : {}),
      ...(rules.ourRules ? { ourRules: rules.ourRules } : {}),
    });

  /** Runs `p`, expects `code`, and checks storage and rules did not change. */
  async function expectRefused(
    h: ContractHarness,
    p: () => Promise<unknown>,
    code: TrackerErrorCode,
  ) {
    const before = normTables(await h.read());
    const rulesBefore = await h.readRules();
    const err = await expectTrackerError(p(), code);
    expect(normTables(await h.read())).toEqual(before);
    expect(await h.readRules()).toEqual(rulesBefore);
    return err;
  }

  return { setup, expectRefused };
}
