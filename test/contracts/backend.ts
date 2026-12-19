/**
 * Backend contract suite (HLD §6.3). One `describe` block run against every
 * TrackerBackend: memory and Google Sheets (fake API).
 *
 * Assertions on storage go through `read()` and the tolerant helpers below, so
 * a backend may store dates as serial numbers and blanks as '' / null /
 * missing trailing cells.
 */
import { describe, expect, it } from "vitest";
import { categoriesTable, SEED_CATEGORIES } from "../../src/tracker/categories";
import {
  ruleSpecs,
  formattingVersion,
  headerWidth,
} from "../../src/tracker/colors";
import { toLocalDate } from "../../src/tracker/dates";
import { rowKey } from "../../src/tracker/keys";
import { SEED_LABELS } from "../../src/tracker/labels";
import type { Cell, TrackerTables } from "../../src/tracker/parse";
import type { NewRow } from "../../src/tracker/rows";
import { SEED_SETTINGS } from "../../src/tracker/settings";
import { settingsTable, statusesTable } from "../../src/tracker/tabs";
import type { LocalDate, RowRef } from "../../src/tracker/types";
import { TrackerError, type TrackerErrorCode } from "../../src/errors";
import type { TrackerBackend } from "../../src/backends/types";
import { updateCells } from "../../src/backends/row-ops";
import { setStatus, type CellEdit } from "../../src/backends/table-ops";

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
} {
  return {
    main: normTable(t.main),
    statuses: normTable(t.statuses),
    settings: normTable(t.settings),
    categories: normTable(t.categories),
  };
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

async function expectTrackerError(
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

const HEADER = [
  "Company",
  "Title",
  "Status",
  "Added on",
  "Updated on",
  "Notes",
  "Referral",
];

function baseTables(): TrackerTables {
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

function historyTables(): TrackerTables {
  return {
    ...baseTables(),
    settings: settingsTable({ statusMode: "history" }),
  };
}

const ref = (company: string, title: string, rowNumber: number): RowRef => ({
  key: rowKey(company, title),
  rowNumber,
});

const NEW_ROW: NewRow = {
  company: "Umbrella",
  title: "Researcher",
  status: "Saved",
  updatedOn: CONTRACT_TODAY,
  notes: "fresh",
};

export function runBackendContract(name: string, make: ContractFactory): void {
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

  describe(`backend contract: ${name}`, () => {
    describe("table-op edits", () => {
      /** The tables as the op saw them, wrapped as a document. */
      const docOf = (tables: TrackerTables) => ({
        tables: {
          main: tables.main,
          statuses: tables.statuses ?? [],
          settings: tables.settings ?? [],
          categories: tables.categories ?? [],
        },
        rules: [],
      });
      function expectStored(
        t: TrackerTables,
        edits: CellEdit[],
        rowIndexOf: (e: CellEdit) => number,
      ) {
        expect(edits.length).toBeGreaterThan(0);
        for (const e of edits) {
          const cell = t.main[rowIndexOf(e)]?.[e.columnIndex];
          const stored = e.isDate
            ? (toLocalDate(cell ?? null) ?? cellText(cell))
            : cellText(cell);
          expect(stored).toBe(e.value);
        }
      }

      it("both backends store exactly the edits setStatus returned", async () => {
        const h = await setup();
        const target = ref("Globex", "Designer", 2);
        const { edits } = setStatus(
          docOf(await h.read()),
          target,
          "Tech interview",
          ["Saved"],
          CONTRACT_TODAY,
        );
        const res = await h.backend.setStatus(target, "Tech interview", [
          "Saved",
        ]);
        // The row may be re-sorted; follow it.
        expectStored(await h.read(), edits, () => res.ref.rowNumber - 1);
      });

      it("both backends store exactly the edits updateCells returned", async () => {
        const h = await setup();
        const target = ref("Acme", "Engineer", 3);
        const changes = { Notes: "edited", Referral: "Cleo" };
        const { edits } = updateCells(
          docOf(await h.read()),
          target,
          changes,
          {},
        );
        await h.backend.updateCells(target, changes, {});
        expectStored(await h.read(), edits, (e) => e.rowIndex);
      });
    });

    describe("load", () => {
      it("maps reordered headers and keeps extra columns", async () => {
        const h = await setup({
          main: [
            ["Notes", "Referral", "Title", "Status", "Company", "Updated on"],
            ["n", "Bob", "Engineer", "Applied", "Acme", "2026-03-01"],
          ],
        });
        const { schema, rows } = await h.backend.load();
        expect(schema.columns).toMatchObject({
          Notes: 0,
          Title: 2,
          Status: 3,
          Company: 4,
          "Updated on": 5,
        });
        expect(schema.extraHeaders).toEqual(["Referral"]);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          ref: ref("Acme", "Engineer", 2),
          company: "Acme",
          title: "Engineer",
          status: ["Applied"],
          notes: "n",
          updatedOn: "2026-03-01",
          extra: { Referral: "Bob" },
        });
      });

      it("reads status mode, custom labels and unknown labels", async () => {
        const t = historyTables();
        t.statuses = [
          ...(t.statuses ?? []),
          ["Phone call", "Offer", "#ABCDEF"],
        ];
        t.main.push(["Hooli", "Dev", "Applied, Mystery", "", "", "", ""]);
        const h = await setup(t);
        const { schema, unknownLabels } = await h.backend.load();
        expect(schema.statusMode).toBe("history");
        expect(schema.labels).toContainEqual({
          label: "Phone call",
          category: "Offer",
        });
        expect(unknownLabels).toEqual(["Mystery"]);
      });

      it("fails with SchemaInvalid without Company and Title columns", async () => {
        const h = await setup({
          main: [
            ["Foo", "Bar"],
            ["a", "b"],
          ],
        });
        await expectTrackerError(h.backend.load(), "SchemaInvalid");
      });
    });

    describe("insertRow", () => {
      it("puts the row at its sorted place (Saved, newest first: row 2) and shifts the others down", async () => {
        const h = await setup();
        const before = normTable((await h.read()).main);
        const r = await h.backend.insertRow(NEW_ROW);
        expect(r).toEqual(ref("Umbrella", "Researcher", 2));
        const t = await h.read();
        expect(normTable(t.main)[0]).toEqual(before[0]);
        expect(cellAt(t, 2, "Company")).toBe("Umbrella");
        expect(cellAt(t, 2, "Title")).toBe("Researcher");
        expect(cellAt(t, 2, "Status")).toBe("Saved");
        expect(cellAt(t, 2, "Notes")).toBe("fresh");
        expect(cellAt(t, 2, "Referral")).toBe("");
        expect(dateAt(t, 2, "Updated on")).toBe(CONTRACT_TODAY);
        expect(dateAt(t, 2, "Added on")).toBe(CONTRACT_TODAY);
        expect(normTable(t.main).slice(2)).toEqual(before.slice(1));
        const { rows } = await h.backend.load();
        expect(rows.map((x) => x.company)).toEqual([
          "Umbrella",
          "Globex",
          "Acme",
          "Initech",
        ]);
        expect(rows.map((x) => x.ref.rowNumber)).toEqual([2, 3, 4, 5]);
      });

      it("writes into the mapped columns of a reordered header", async () => {
        const h = await setup({
          main: [
            ["Notes", "Extra", "Title", "Status", "Company"],
            ["n", "x", "Engineer", "Applied", "Acme"],
          ],
        });
        await h.backend.insertRow({
          company: "Umbrella",
          title: "Researcher",
          status: "Saved",
          notes: "z",
        });
        const t = await h.read();
        expect(normTable(t.main)[1]).toEqual([
          "z",
          "",
          "Researcher",
          "Saved",
          "Umbrella",
        ]);
        expect(normTable(t.main)[2]).toEqual([
          "n",
          "x",
          "Engineer",
          "Applied",
          "Acme",
        ]);
      });

      it("keeps the dates a row was inserted with", async () => {
        const h = await setup();
        await h.backend.insertRow({
          company: "Umbrella",
          title: "Researcher",
          addedOn: "2026-01-02",
          updatedOn: "2026-01-03",
        });
        const t = await h.read();
        expect(dateAt(t, 5, "Added on")).toBe("2026-01-02");
        expect(dateAt(t, 5, "Updated on")).toBe("2026-01-03");
      });

      it("refuses an existing Company + Title (other case and spacing) with Duplicate", async () => {
        const h = await setup();
        await expectRefused(
          h,
          () => h.backend.insertRow({ company: "  acme ", title: "ENGINEER" }),
          "Duplicate",
        );
      });

      it("re-running the same insert after it succeeded gives Duplicate and keeps one row", async () => {
        const h = await setup();
        await h.backend.insertRow(NEW_ROW);
        await expectRefused(h, () => h.backend.insertRow(NEW_ROW), "Duplicate");
        const { rows } = await h.backend.load();
        expect(
          rows.filter((r) => r.ref.key === rowKey("Umbrella", "Researcher")),
        ).toHaveLength(1);
      });

      it("refuses a blank Company with SchemaInvalid", async () => {
        const h = await setup();
        await expectRefused(
          h,
          () => h.backend.insertRow({ company: "  ", title: "X" }),
          "SchemaInvalid",
        );
      });

      it("accepts an empty Title (company-only row); a second one is a Duplicate, one with a Title is not", async () => {
        const h = await setup();
        await h.backend.insertRow({ company: "Initech", title: "" });
        expect(
          normTable((await h.read()).main).some(
            (r) => r[0] === "Initech" && r[1] === "",
          ),
        ).toBe(true);
        await expectRefused(
          h,
          () => h.backend.insertRow({ company: "Initech", title: "" }),
          "Duplicate",
        );
        await h.backend.insertRow({ company: "Initech", title: "Dev" });
      });
    });

    describe("sorting", () => {
      const sortTables = (main: string[][]): TrackerTables => ({
        ...baseTables(),
        main: [[...HEADER], ...main],
      });
      const companies = (t: TrackerTables): string[] =>
        normTable(t.main)
          .slice(1)
          .map((r) => r[0] ?? "");

      it("an insert lands in its sorted place: category, then Updated on newest first", async () => {
        const h = await setup(
          sortTables([
            ["S1", "T", "Saved", "", "2026-03-10", "", ""],
            ["S2", "T", "Saved", "", "2026-03-01", "", ""],
            ["A1", "T", "Applied", "", "2026-03-20", "", ""],
          ]),
        );
        const r = await h.backend.insertRow({
          company: "New",
          title: "T",
          status: "Saved",
          updatedOn: "2026-03-05",
        });
        expect(r).toEqual(ref("New", "T", 3));
        expect(companies(await h.read())).toEqual(["S1", "New", "S2", "A1"]);
        const top = await h.backend.insertRow({
          company: "Newest",
          title: "T",
          status: "Saved",
          updatedOn: "2026-03-30",
        });
        expect(top.rowNumber).toBe(2);
        expect(companies(await h.read())).toEqual([
          "Newest",
          "S1",
          "New",
          "S2",
          "A1",
        ]);
      });

      it("setting Updated on stores a date and moves the row to its place in the group", async () => {
        const h = await setup(
          sortTables([
            ["S1", "T", "Saved", "", "2026-03-10", "", ""],
            ["S2", "T", "Saved", "", "2026-03-01", "", ""],
            ["A1", "T", "Applied", "", "2026-03-20", "", ""],
          ]),
        );
        const r = await h.backend.updateCells(
          ref("S2", "T", 3),
          { "Updated on": "2026-03-15" },
          { "Updated on": "2026-03-01" },
        );
        expect(r).toEqual(ref("S2", "T", 2));
        const t = await h.read();
        expect(companies(t)).toEqual(["S2", "S1", "A1"]);
        expect(dateAt(t, 2, "Updated on")).toBe("2026-03-15");
      });

      it("a status change moves the row to its new category group", async () => {
        const h = await setup();
        const res = await h.backend.setStatus(
          ref("Acme", "Engineer", 3),
          "Offer",
          ["Applied"],
        );
        expect(res.ref).toEqual(ref("Acme", "Engineer", 2));
        const t = await h.read();
        expect(companies(t)).toEqual(["Acme", "Globex", "Initech"]);
        expect(cellAt(t, 2, "Status")).toBe("Offer");
        expect(cellAt(t, 2, "Referral")).toBe("Bob"); // extra columns travel
        expect(cellAt(t, 2, "Notes")).toBe("n1");
        expect(dateAt(t, 2, "Added on")).toBe("2026-03-01");
      });

      it("load sorts an out-of-order sheet and returns the rows in the new order", async () => {
        const h = await setup(
          sortTables([
            ["C", "T", "Position closed", "", "2026-03-09", "", "rc"],
            ["A", "T", "Applied", "", "2026-03-01", "", "ra"],
            ["I", "T", "Tech interview", "", "2026-03-02", "", "ri"],
            ["S", "T", "Saved", "", "2026-03-03", "", "rs"],
            ["O", "T", "Offer", "", "2026-03-04", "", "ro"],
          ]),
        );
        const { rows } = await h.backend.load();
        expect(rows.map((r) => r.company)).toEqual(["O", "S", "A", "I", "C"]);
        expect(rows.map((r) => r.ref.rowNumber)).toEqual([2, 3, 4, 5, 6]);
        const stored = normTable((await h.read()).main);
        expect(stored.map((r) => r[0])).toEqual([
          "Company",
          "O",
          "S",
          "A",
          "I",
          "C",
        ]);
        expect(stored.map((r) => r[6])).toEqual([
          "Referral",
          "ro",
          "rs",
          "ra",
          "ri",
          "rc",
        ]);
      });

      it("load leaves a sorted sheet as it is", async () => {
        const h = await setup();
        const before = normTables(await h.read());
        await h.backend.load();
        expect(normTables(await h.read())).toEqual(before);
      });
    });

    describe("setStatus", () => {
      it("single mode replaces the cell and writes Updated on", async () => {
        const h = await setup();
        const res = await h.backend.setStatus(
          ref("Globex", "Designer", 2),
          "tech interview",
          ["Saved"],
        );
        expect(res.ref).toEqual(ref("Globex", "Designer", 3)); // moved below Acme (Applied)
        expect(res.transition).toMatchObject({
          changed: true,
          newCell: "Tech interview",
          updatedOn: CONTRACT_TODAY,
        });
        const t = await h.read();
        expect(cellAt(t, 3, "Status")).toBe("Tech interview");
        expect(dateAt(t, 3, "Updated on")).toBe(CONTRACT_TODAY);
        expect(dateAt(t, 3, "Added on")).toBeUndefined();
        expect(cellAt(t, 3, "Company")).toBe("Globex");
      });

      it("history mode appends to the chain and writes Updated on", async () => {
        const h = await setup(historyTables());
        const res = await h.backend.setStatus(
          ref("Acme", "Engineer", 3),
          "Tech interview",
          ["Applied"],
        );
        expect(res.transition.newCell).toBe("Applied, Tech interview");
        const t = await h.read();
        expect(cellAt(t, 3, "Status")).toBe("Applied, Tech interview");
        expect(dateAt(t, 3, "Updated on")).toBe(CONTRACT_TODAY);
        expect(dateAt(t, 3, "Added on")).toBe("2026-03-01");
        expect(
          (await h.backend.load()).rows.find((r) => r.company === "Acme")
            ?.status,
        ).toEqual(["Applied", "Tech interview"]);
      });

      it("history mode uses a line break as separator after a trailing line break", async () => {
        const tables = historyTables();
        const row = tables.main[2]; // Acme
        if (row) row[2] = "Applied\n";
        const h = await setup(tables);
        await h.backend.setStatus(
          ref("Acme", "Engineer", 3),
          "Tech interview",
          ["Applied"],
        );
        expect(cellAt(await h.read(), 3, "Status")).toBe(
          "Applied\nTech interview",
        );
      });

      it("the current label again writes nothing", async () => {
        const h = await setup();
        const before = normTables(await h.read());
        const res = await h.backend.setStatus(
          ref("Globex", "Designer", 2),
          "saved",
          ["Saved"],
        );
        expect(res.transition.changed).toBe(false);
        expect(normTables(await h.read())).toEqual(before);
      });

      it("compares expected trimmed and case-insensitively", async () => {
        const h = await setup(historyTables());
        await h.backend.setStatus(ref("Acme", "Engineer", 3), "Offer", [
          " applied ",
        ]);
        expect(cellAt(await h.read(), 2, "Status")).toBe("Applied, Offer");
      });

      it("finds the row by key when the rowNumber hint is stale after an insert", async () => {
        const h = await setup();
        const stale = (await h.backend.load()).rows.find(
          (r) => r.company === "Globex",
        )?.ref;
        expect(stale?.rowNumber).toBe(2);
        await h.backend.insertRow(NEW_ROW);
        const res = await h.backend.setStatus(stale as RowRef, "Applied", [
          "Saved",
        ]);
        expect(res.ref).toEqual(ref("Globex", "Designer", 3));
        const t = await h.read();
        expect(cellAt(t, 3, "Company")).toBe("Globex");
        expect(cellAt(t, 3, "Status")).toBe("Applied");
        expect(cellAt(t, 4, "Status")).toBe("Applied"); // Acme, unchanged
        expect(cellAt(t, 2, "Status")).toBe("Saved"); // the inserted row, unchanged
      });

      it("fails with AmbiguousRow when the key is on two rows", async () => {
        const t = baseTables();
        t.main.push(["ACME ", " engineer", "Saved", "", "", "", ""]);
        const h = await setup(t);
        await expectRefused(
          h,
          () =>
            h.backend.setStatus(ref("Acme", "Engineer", 3), "Offer", [
              "Applied",
            ]),
          "AmbiguousRow",
        );
      });

      it("fails with RowNotFound for a missing key", async () => {
        const h = await setup();
        await expectRefused(
          h,
          () => h.backend.setStatus(ref("Nope", "None", 2), "Offer", []),
          "RowNotFound",
        );
      });

      it("refuses with Conflict and current when expected differs from the cell", async () => {
        const h = await setup();
        const err = await expectRefused(
          h,
          () =>
            h.backend.setStatus(ref("Globex", "Designer", 2), "Offer", [
              "Applied",
            ]),
          "Conflict",
        );
        expect(err.current).toEqual({ Status: "Saved" });
      });

      it("refuses with Conflict when expected has a different chain length", async () => {
        const h = await setup(historyTables());
        await expectRefused(
          h,
          () => h.backend.setStatus(ref("Acme", "Engineer", 3), "Offer", []),
          "Conflict",
        );
      });

      it("refuses an empty or comma label with SchemaInvalid", async () => {
        const h = await setup();
        const r = ref("Globex", "Designer", 2);
        await expectRefused(
          h,
          () => h.backend.setStatus(r, "A, B", ["Saved"]),
          "SchemaInvalid",
        );
        await expectRefused(
          h,
          () => h.backend.setStatus(r, "  ", ["Saved"]),
          "SchemaInvalid",
        );
      });
    });

    describe("updateCells", () => {
      it("writes only the given columns and leaves extra columns intact", async () => {
        const h = await setup();
        const before = normTable((await h.read()).main);
        await h.backend.updateCells(
          ref("Acme", "Engineer", 3),
          { Notes: "new note" },
          { Notes: "n1" },
        );
        const t = await h.read();
        const after = normTable(t.main);
        const notes = colIndex(t, "Notes");
        const expected = before.map((r) => [...r]);
        (expected[2] as string[])[notes] = "new note";
        expect(after).toEqual(expected);
        expect(cellAt(t, 3, "Referral")).toBe("Bob");
      });

      it("a row with a blank Company takes an edit to another cell", async () => {
        const seed = baseTables();
        seed.main.push(["", "Tester", "Saved", "", "2026-03-02", "", ""]);
        const h = await setup(seed);
        await h.backend.updateCells(
          ref("", "Tester", 5),
          { Notes: "x" },
          { Notes: "" },
        );
        expect(cellAt(await h.read(), 5, "Notes")).toBe("x");
      });

      it("refuses a change to Added on, and an Updated on that is not a date", async () => {
        const h = await setup();
        await expectRefused(
          h,
          () =>
            h.backend.updateCells(
              ref("Globex", "Designer", 2),
              { "Added on": "2026-03-10" },
              { "Added on": "" },
            ),
          "SchemaInvalid",
        );
        await expectRefused(
          h,
          () =>
            h.backend.updateCells(
              ref("Globex", "Designer", 2),
              { "Updated on": "tomorrow" },
              {},
            ),
          "SchemaInvalid",
        );
      });

      it("refuses a change to a column the tracker does not have", async () => {
        const h = await setup();
        await expectRefused(
          h,
          () =>
            h.backend.updateCells(
              ref("Acme", "Engineer", 3),
              { Salary: "100k" },
              {},
            ),
          "SchemaInvalid",
        );
      });

      it("compares expected with the trimmed cell", async () => {
        const h = await setup();
        await h.backend.updateCells(
          ref("Acme", "Engineer", 3),
          { Notes: "ok" },
          { Notes: " n1 ", Referral: " Bob " },
        );
        expect(cellAt(await h.read(), 3, "Notes")).toBe("ok");
      });

      it("refuses with Conflict and current when expected differs", async () => {
        const h = await setup();
        const err = await expectRefused(
          h,
          () =>
            h.backend.updateCells(
              ref("Acme", "Engineer", 3),
              { Notes: "x" },
              { Notes: "other", Referral: "Ann" },
            ),
          "Conflict",
        );
        expect(err.current).toEqual({ Notes: "n1", Referral: "Bob" });
      });

      it("refuses a change to Status with SchemaInvalid", async () => {
        const h = await setup();
        await expectRefused(
          h,
          () =>
            h.backend.updateCells(
              ref("Acme", "Engineer", 3),
              { Status: "Offer" },
              {},
            ),
          "SchemaInvalid",
        );
      });

      it("finds the row by key after an insert; RowNotFound and AmbiguousRow refuse", async () => {
        const h = await setup();
        await h.backend.insertRow(NEW_ROW);
        await h.backend.updateCells(
          ref("Acme", "Engineer", 3),
          { Notes: "moved" },
          { Notes: "n1" },
        );
        expect(cellAt(await h.read(), 4, "Notes")).toBe("moved");
        expect(cellAt(await h.read(), 2, "Notes")).toBe("fresh");
        await expectRefused(
          h,
          () => h.backend.updateCells(ref("No", "Pe", 2), { Notes: "x" }, {}),
          "RowNotFound",
        );

        const t = baseTables();
        t.main.push(["acme", "engineer", "", "", "", "", ""]);
        const h2 = await setup(t);
        await expectRefused(
          h2,
          () =>
            h2.backend.updateCells(
              ref("Acme", "Engineer", 3),
              { Notes: "x" },
              {},
            ),
          "AmbiguousRow",
        );
      });

      it("refuses a rename onto another row with Duplicate, leaving the row alone", async () => {
        const h = await setup();
        await expectRefused(
          h,
          () =>
            h.backend.updateCells(
              ref("Globex", "Designer", 2),
              { Company: "Acme", Title: "Engineer" },
              {},
            ),
          "Duplicate",
        );
        const t = await h.read();
        expect(cellAt(t, 2, "Company")).toBe("Globex");
        expect(cellAt(t, 2, "Title")).toBe("Designer");
      });

      it("reports a user column's header and value in Conflict current", async () => {
        const t = baseTables();
        t.main = t.main.map((r, i) => [...r, i === 0 ? "Recruiter" : "Cara"]);
        const h = await setup(t);
        const err = await expectRefused(
          h,
          () =>
            h.backend.updateCells(
              ref("Acme", "Engineer", 3),
              { Recruiter: "Zed" },
              { Recruiter: "old" },
            ),
          "Conflict",
        );
        expect(err.current).toEqual({ Recruiter: "Cara" });
      });

      it("a Conflict on the second of two 'Foo' columns reports Foo (2)", async () => {
        const t = baseTables();
        t.main = t.main.map((r, i) =>
          i === 0 ? [...r, "Foo", "Foo"] : [...r, "one", "two"],
        );
        const h = await setup(t);
        const err = await expectRefused(
          h,
          () =>
            h.backend.updateCells(
              ref("Acme", "Engineer", 3),
              { "Foo (2)": "new" },
              { "Foo (2)": "stale" },
            ),
          "Conflict",
        );
        expect(err.current).toEqual({ "Foo (2)": "two" });
      });
    });

    describe("header-keyed edits and undoStatus (board HLD §8.2, §8.3)", () => {
      it("edits a user column and returns the ref under a new key after a rename", async () => {
        const h = await setup();
        const next = await h.backend.updateCells(
          ref("Initech", "Analyst", 4),
          { Referral: "Zed", Title: "Lead" },
          { Referral: "Ann" },
        );
        expect(next).toEqual(ref("Initech", "Lead", 4));
        const t = await h.read();
        expect(cellAt(t, 4, "Referral")).toBe("Zed");
        expect(cellAt(t, 4, "Title")).toBe("Lead");
        expect(cellAt(t, 4, "Company")).toBe("Initech");
      });

      it("refuses a formula cell with FormulaCell and leaves the sheet alone", async () => {
        const h = await setup(baseTables(), { formulas: ["2:5"] });
        await expectRefused(
          h,
          () =>
            h.backend.updateCells(
              ref("Acme", "Engineer", 3),
              { Notes: "x", Referral: "Y" },
              {},
            ),
          "FormulaCell",
        );
        await h.backend.updateCells(
          ref("Acme", "Engineer", 3),
          { Referral: "Y" },
          { Referral: "Bob" },
        );
        expect(cellAt(await h.read(), 3, "Referral")).toBe("Y");
      });

      it("refuses a number cell in a user column with TypedCell and marks it typed on load", async () => {
        const t = baseTables();
        t.main = t.main.map((r, i) =>
          i === 2 ? [...r.slice(0, 6), 46372] : r,
        );
        const h = await setup(t);
        const row = (await h.backend.load()).rows.find(
          (r) => r.company === "Acme",
        );
        expect(row?.typed).toEqual(["Referral"]);
        expect(row?.extra.Referral).toBe("46372");
        const other = (await h.backend.load()).rows.find(
          (r) => r.company === "Initech",
        );
        expect(other?.typed).toBeUndefined();
        const err = await expectRefused(
          h,
          () =>
            h.backend.updateCells(
              ref("Acme", "Engineer", 3),
              { Notes: "x", Referral: "Y" },
              {},
            ),
          "TypedCell",
        );
        expect(err.message).toBe(
          "This cell holds a number or a date in the sheet. Edit it there.",
        );
        await h.backend.updateCells(
          ref("Acme", "Engineer", 3),
          { Notes: "x" },
          { Referral: "46372" },
        );
        expect(cellAt(await h.read(), 3, "Notes")).toBe("x");
      });

      it("refuses a typed cell with TypedCell, not Conflict, when expected is stale", async () => {
        const t = baseTables();
        t.main = t.main.map((r, i) =>
          i === 2 ? [...r.slice(0, 6), 46372] : r,
        );
        const h = await setup(t);
        await expectRefused(
          h,
          () =>
            h.backend.updateCells(
              ref("Acme", "Engineer", 3),
              { Referral: "Y" },
              { Referral: "stale" },
            ),
          "TypedCell",
        );
      });

      it("refuses a formula cell with FormulaCell, not Conflict, when expected is stale", async () => {
        const h = await setup(baseTables(), { formulas: ["2:5"] });
        await expectRefused(
          h,
          () =>
            h.backend.updateCells(
              ref("Acme", "Engineer", 3),
              { Notes: "x" },
              { Notes: "stale" },
            ),
          "FormulaCell",
        );
      });

      it("undoStatus restore puts back the cell and date, and re-sorts", async () => {
        const h = await setup();
        const moved = await h.backend.setStatus(
          ref("Globex", "Designer", 2),
          "Tech interview",
          ["Saved"],
        );
        expect(moved.ref.rowNumber).toBe(3);
        const back = await h.backend.undoStatus(
          moved.ref,
          moved.transition.undo,
          "2026-03-02",
          ["Tech interview"],
        );
        expect(back).toEqual(ref("Globex", "Designer", 2));
        const t = await h.read();
        expect(cellAt(t, 2, "Company")).toBe("Globex");
        expect(cellAt(t, 2, "Status")).toBe("Saved");
        expect(dateAt(t, 2, "Updated on")).toBe("2026-03-02");
        expect(cellAt(t, 3, "Company")).toBe("Acme");
        expect(cellAt(t, 4, "Company")).toBe("Initech");
      });

      it("undoStatus removeLast drops the last label in history mode", async () => {
        const h = await setup(historyTables());
        const moved = await h.backend.setStatus(
          ref("Acme", "Engineer", 3),
          "Offer",
          ["Applied"],
        );
        expect(moved.ref.rowNumber).toBe(2); // Offer sorts first
        const back = await h.backend.undoStatus(
          moved.ref,
          moved.transition.undo,
          "2026-03-01",
          ["Applied", "Offer"],
        );
        expect(back).toEqual(ref("Acme", "Engineer", 3));
        const t = await h.read();
        expect(cellAt(t, 3, "Status")).toBe("Applied");
        expect(dateAt(t, 3, "Updated on")).toBe("2026-03-01");
        expect(cellAt(t, 2, "Company")).toBe("Globex");
      });

      it("undoStatus refuses with Conflict when the status moved on", async () => {
        const h = await setup();
        await expectRefused(
          h,
          () =>
            h.backend.undoStatus(
              ref("Acme", "Engineer", 3),
              { kind: "restore", previousCell: "Saved" },
              "",
              ["Offer"],
            ),
          "Conflict",
        );
      });

      it("setSetting stores boardColumns (canonical names) and staleDays", async () => {
        const h = await setup();
        await h.backend.setSetting("boardColumns", "applied, saved");
        await h.backend.setSetting("staleDays", "30");
        const t = await h.read();
        expect(settingAt(t, "Board columns")).toBe("Applied, Saved");
        expect(settingAt(t, "Stale after (days)")).toBe("30");
        const s = (await h.backend.load()).schema.settings;
        expect(s?.boardColumns).toBe("Applied, Saved");
        expect(s?.staleDays).toBe("30");
        await h.backend.setSetting("boardColumns", '"offer", "Saved"');
        expect(settingAt(await h.read(), "Board columns")).toBe("Offer, Saved");
        await expectRefused(
          h,
          () => h.backend.setSetting("boardColumns", "Nope"),
          "SchemaInvalid",
        );
        await expectRefused(
          h,
          () => h.backend.setSetting("staleDays", "0"),
          "SchemaInvalid",
        );
      });
    });

    describe("ensureSchema", () => {
      it("seeds the settings rows on a blank Settings tab only", async () => {
        const blank = await setup({ main: baseTables().main });
        await blank.backend.ensureSchema();
        const t = await blank.read();
        expect(settingAt(t, "Status mode")).toBe("Single");
        expect(settingAt(t, "Default status")).toBe("Saved");
        expect(settingAt(t, "Fresh posts window (hours)")).toBe("12");
        const seed = baseTables();
        seed.settings = settingsTable({ statusMode: "single" });
        const kept = await setup(seed);
        await kept.backend.ensureSchema();
        expect(settingAt(await kept.read(), "Default status")).toBe("");
      });

      it("appends only the missing standard columns at the right, in standard order", async () => {
        const h = await setup();
        const before = normTable((await h.read()).main);
        await h.backend.ensureSchema();
        const t = await h.read();
        const after = normTable(t.main);
        expect(after[0]).toEqual([...HEADER, "Link", "Salary"]);
        expect(after.slice(1)).toEqual(before.slice(1));
        const { schema } = await h.backend.load();
        expect(schema.columns).toMatchObject({
          Company: 0,
          Notes: 5,
          Link: 7,
          Salary: 8,
        });
        expect(schema.extraHeaders).toEqual(["Referral"]);
      });

      it("appends after the widest data row so unheaded user data keeps no label", async () => {
        const h = await setup({
          main: [
            ["Company", "Title", "Status", "Notes"],
            ["Acme", "Engineer", "Applied", "n", "", "user data"],
            ["Globex", "Designer", "Saved"],
          ],
        });
        await h.backend.ensureSchema();
        const t = await h.read();
        expect(normTable(t.main)[0]).toEqual([
          "Company",
          "Title",
          "Status",
          "Notes",
          "",
          "",
          "Link",
          "Added on",
          "Updated on",
          "Salary",
        ]);
        expect(cellAt(t, 2, "Link")).toBe("");
        expect(cellText(t.main[1]?.[5])).toBe("user data");
        const { schema } = await h.backend.load();
        expect(schema.columns).toMatchObject({ Notes: 3, Link: 6, Salary: 9 });
        expect(schema.extraHeaders).toEqual([]);
      });

      it("twice equals once", async () => {
        const h = await setup({
          main: [
            ["Title", "Company"],
            ["Engineer", "Acme"],
          ],
        });
        await h.backend.ensureSchema();
        const once = normTables(await h.read());
        await h.backend.ensureSchema();
        expect(normTables(await h.read())).toEqual(once);
        expect(once.main[0]).toEqual([
          "Title",
          "Company",
          "Link",
          "Status",
          "Added on",
          "Updated on",
          "Salary",
          "Notes",
        ]);
      });

      it("creates Statuses, Categories and Settings when they are empty", async () => {
        const h = await setup({ main: [[...HEADER]] });
        await h.backend.ensureSchema();
        const t = normTables(await h.read());
        expect(t.categories).toEqual(
          normTable(categoriesTable(SEED_CATEGORIES)),
        );
        expect(t.statuses).toEqual(normTable(statusesTable(SEED_LABELS)));
        expect(t.settings).toEqual(
          normTable(settingsTable({ statusMode: "single", ...SEED_SETTINGS })),
        );
      });

      it("leaves header-only Statuses and Categories alone", async () => {
        const seed = historyTables();
        seed.statuses = [["Label", "Category"]];
        seed.categories = [["Category", "Color", "Meaning"]];
        const h = await setup(seed);
        const before = normTables(await h.read());
        await h.backend.ensureSchema();
        const after = normTables(await h.read());
        expect(after.statuses).toEqual(before.statuses);
        expect(after.categories).toEqual(before.categories);
        expect(after.settings).toEqual(before.settings);
      });
    });

    describe("ensureFormatting", () => {
      it("is idempotent on stored tables", async () => {
        const h = await setup();
        await h.backend.ensureFormatting();
        const once = normTables(await h.read());
        await h.backend.ensureFormatting();
        expect(normTables(await h.read())).toEqual(once);
        expect(once.main).toEqual(normTable(baseTables().main));
      });

      it("seeds the Categories table when it is missing", async () => {
        const { main, statuses, settings } = baseTables();
        const h = await setup({ main, statuses, settings });
        expect(normTable((await h.read()).categories)).toEqual([]);
        await h.backend.ensureFormatting();
        expect(normTable((await h.read()).categories)).toEqual(
          normTable(categoriesTable(SEED_CATEGORIES)),
        );
      });

      it("keeps a header-only Categories table and colours nothing", async () => {
        const header = [["Category", "Color", "Meaning"]];
        const h = await setup({ ...baseTables(), categories: header });
        await h.backend.ensureFormatting();
        expect(normTable((await h.read()).categories)).toEqual(
          normTable(header),
        );
        expect((await h.readRules()).ours).toBe(0);
      });

      it("a colour edited in Categories changes the Formatting version", async () => {
        const plain = await setup();
        await plain.backend.ensureFormatting();
        const edited = categoriesTable(SEED_CATEGORIES);
        edited[1] = ["Offer", "#00FF00", "Got an offer"];
        const h = await setup({ ...baseTables(), categories: edited });
        await h.backend.ensureFormatting();
        const { schema } = await h.backend.load();
        expect(schema.categories.find((c) => c.name === "Offer")?.color).toBe(
          "#00FF00",
        );
        const version = (t: TrackerTables) =>
          settingAt(t, "Formatting version");
        expect(version(await h.read())).toBe(
          formattingVersion(
            schema.labels,
            schema.columns.Status ?? -1,
            schema.categories,
            headerWidth((await h.read()).main[0] ?? []),
          ),
        );
        expect(version(await h.read())).not.toBe(version(await plain.read()));
        expect(settingAt(await h.read(), "Status mode")).toBe("Single");
        expect(normTable((await h.read()).categories)).toEqual(
          normTable(edited),
        );
      });

      it("replaces a stale rule of ours and keeps user rules", async () => {
        const h = await setup(baseTables(), {
          userRules: ["user rule 1", "user rule 2"],
          ourRules: [STALE_OUR_RULE],
        });
        expect(await h.readRules()).toEqual({
          ours: 1,
          user: ["user rule 1", "user rule 2"],
        });
        await h.backend.ensureFormatting();
        const { schema } = await h.backend.load();
        const expected = {
          ours: ruleSpecs(schema.labels, schema.categories).length,
          user: ["user rule 1", "user rule 2"],
        };
        expect(await h.readRules()).toEqual(expected);
        await h.backend.ensureFormatting();
        expect(await h.readRules()).toEqual(expected);
      });
    });

    describe("setStatusMode", () => {
      it("'history' is stored and loaded, other settings kept", async () => {
        const seed = baseTables();
        seed.settings = settingsTable({
          statusMode: "single",
          formattingVersion: "abcd1234",
        });
        const h = await setup(seed);
        await h.backend.setStatusMode("history");
        expect((await h.backend.load()).schema.statusMode).toBe("history");
        const t = await h.read();
        expect(settingAt(t, "Status mode")).toBe("History");
        expect(settingAt(t, "Formatting version")).toBe("abcd1234");
        await h.backend.setStatus(ref("Acme", "Engineer", 3), "Offer", [
          "Applied",
        ]);
        expect(cellAt(await h.read(), 2, "Status")).toBe("Applied, Offer");
      });

      it("'single' switches back", async () => {
        const h = await setup(historyTables());
        await h.backend.setStatusMode("single");
        expect((await h.backend.load()).schema.statusMode).toBe("single");
      });

      it("works when Settings is empty", async () => {
        const h = await setup({ main: baseTables().main });
        await h.backend.setStatusMode("history");
        expect((await h.backend.load()).schema.statusMode).toBe("history");
      });
    });

    describe("setSetting", () => {
      it("stores the canonical label and round-trips through load", async () => {
        const h = await setup();
        await h.backend.setSetting("defaultStatus", "tech interview");
        expect((await h.backend.load()).schema.settings?.defaultStatus).toBe(
          "Tech interview",
        );
        expect(settingAt(await h.read(), "Default status")).toBe(
          "Tech interview",
        );
        await h.backend.setSetting("defaultStatus", "");
        expect((await h.backend.load()).schema.settings?.defaultStatus).toBe(
          "",
        );
      });

      it("stores freshHours, keeping other settings", async () => {
        const seed = baseTables();
        seed.settings = settingsTable({
          statusMode: "history",
          formattingVersion: "abcd1234",
          freshHours: "12",
        });
        const h = await setup(seed);
        await h.backend.setSetting("freshHours", "24");
        const t = await h.read();
        expect(settingAt(t, "Fresh posts window (hours)")).toBe("24");
        expect(settingAt(t, "Status mode")).toBe("History");
        expect(settingAt(t, "Formatting version")).toBe("abcd1234");
        expect((await h.backend.load()).schema.settings?.freshHours).toBe("24");
      });

      it.each([
        ["defaultStatus", "No such label"],
        ["freshHours", "0"],
        ["freshHours", "abc"],
        ["freshHours", "169"],
      ] as const)("refuses %s=%s with SchemaInvalid", async (key, value) => {
        const h = await setup();
        await expectRefused(
          h,
          () => h.backend.setSetting(key, value),
          "SchemaInvalid",
        );
      });

      it("seeds a blank Settings tab, then writes the value", async () => {
        const h = await setup({ main: baseTables().main });
        await h.backend.setSetting("freshHours", "48");
        const t = await h.read();
        expect(settingAt(t, "Status mode")).toBe("Single");
        expect(settingAt(t, "Default status")).toBe("Saved");
        expect(settingAt(t, "Fresh posts window (hours)")).toBe("48");
      });
    });

    describe("addLabels", () => {
      it("dedupes against existing labels and within the call", async () => {
        const h = await setup();
        const def = {
          label: "Phone screen",
          category: "In progress",
        };
        await h.backend.addLabels([
          def,
          { ...def, label: " phone SCREEN " },
          { ...def, label: "saved" },
        ]);
        await h.backend.addLabels([def]);
        expect((await h.backend.load()).schema.labels).toContainEqual(def);
        const t = await h.read();
        const names = normTable(t.statuses).map((r) =>
          (r[0] ?? "").toLowerCase(),
        );
        expect(names.filter((n) => n === "phone screen")).toHaveLength(1);
        expect(names.filter((n) => n === "saved")).toHaveLength(1);
      });

      it("works when Statuses is empty", async () => {
        const h = await setup({
          main: baseTables().main,
          categories: categoriesTable(SEED_CATEGORIES),
        });
        await h.backend.addLabels([
          { label: "Phone screen", category: "Offer" },
        ]);
        const { schema } = await h.backend.load();
        expect(schema.labels).toContainEqual({
          label: "Phone screen",
          category: "Offer",
        });
      });

      it("refuses an empty or comma label with SchemaInvalid", async () => {
        const h = await setup();
        await expectRefused(
          h,
          () =>
            h.backend.addLabels([
              { label: "Good", category: "Offer" },
              { label: "a, b", category: "Offer" },
            ]),
          "SchemaInvalid",
        );
        await expectRefused(
          h,
          () => h.backend.addLabels([{ label: " ", category: "Offer" }]),
          "SchemaInvalid",
        );
      });
    });
  });
}
