import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSheetsApi } from "@@/test/fakes/fake-sheets-api";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { rowKey } from "@/tracker/keys";
import type { TrackerTables } from "@/tracker/parse";
import {
  clientFor,
  HEADER,
  seedTables,
  setup,
  TODAY,
} from "@@/test/helpers/sheets-backend";
import { SheetsBackend } from "./backend";
import { quoteTitle } from "./mapping";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("sorting rows (Sheets)", () => {
  const unsorted = (): TrackerTables => ({
    ...seedTables(),
    main: [
      HEADER,
      ["Acme", "Engineer", "", "Applied", 46082, 46082, "", ""],
      ["Globex", "Designer", "", "Saved", "", 46083, "", ""],
      ["Initech", "Analyst", "", "Offer", "", 46080, "", ""],
    ],
  });
  const batches = (api: ReturnType<typeof setup>["api"]) =>
    api.calls.filter((c) => c.path.endsWith(":batchUpdate"));
  const moves = (api: ReturnType<typeof setup>["api"]) =>
    batches(api).flatMap((c) =>
      ((c.body as { requests: object[] }).requests ?? []).filter(
        (r) => "moveDimension" in r,
      ),
    );

  it("moveDimension moves values, number formats and fills with their rows", async () => {
    const { api, backend } = setup(
      unsorted(),
      {},
      { formatOnLoad: false, sortOnLoad: true },
    );
    api.setNumberFormat(3, 6, { type: "CURRENCY", pattern: "$#,##0" });
    api.setFill("Tracker", 3, 0, "#FF0000");
    await backend.load();
    expect(api.tables().main.map((r) => r[0])).toEqual([
      "Company",
      "Initech",
      "Globex",
      "Acme",
    ]);
    expect(api.numberFormat(1, 6)).toEqual({
      type: "CURRENCY",
      pattern: "$#,##0",
    });
    expect(api.numberFormat(3, 6)).toBeUndefined();
    expect(api.fills("Tracker", 0)[0]).toBe("#FF0000");
  });

  it("an insert sends its moves in the same single batchUpdate", async () => {
    const { api, backend } = setup(seedTables(), {}, {});
    await backend.insertRow({
      company: "Umbrella",
      title: "Researcher",
      status: "Applied",
      updatedOn: "2026-12-01",
    });
    expect(batches(api)).toHaveLength(1);
    expect(moves(api).length).toBeGreaterThan(0);
    expect(api.tables().main.map((r) => r[0])).toEqual([
      "Company",
      "Globex",
      "Umbrella",
      "Acme",
    ]);
  });

  it("setStatus returns the final row number and moves in the same batch", async () => {
    const { api, backend } = setup(unsorted(), {}, {});
    const res = await backend.setStatus(
      { key: rowKey("Globex", "Designer"), rowNumber: 3 },
      "Offer",
      ["Saved"],
    );
    expect(res.ref.rowNumber).toBe(2); // Offer, updated today: above Initech's older Offer
    expect(batches(api)).toHaveLength(1);
    expect(moves(api).length).toBeGreaterThan(0);
    expect(api.tables().main.map((r) => r[0])).toEqual([
      "Company",
      "Globex",
      "Initech",
      "Acme",
    ]);
  });

  it("updateCells and addLabels never send moves", async () => {
    const { api, backend } = setup(unsorted(), {}, {});
    await backend.updateCells(
      { key: rowKey("Acme", "Engineer"), rowNumber: 2 },
      { Notes: "x" },
      {},
    );
    await backend.addLabels([{ label: "Zed", category: "Offer" }]);
    expect(moves(api)).toHaveLength(0);
  });

  it("load sorts an out-of-order sheet in one batch; a second load writes nothing", async () => {
    const { api, backend } = setup(
      unsorted(),
      {},
      { formatOnLoad: false, sortOnLoad: true },
    );
    const { rows } = await backend.load();
    expect(rows.map((r) => r.company)).toEqual(["Initech", "Globex", "Acme"]);
    expect(batches(api)).toHaveLength(1);
    await backend.load();
    expect(batches(api)).toHaveLength(1);
  });

  it("formatOnLoad: false means no load-time sort", async () => {
    const { api, backend } = setup(unsorted(), {}, { formatOnLoad: false });
    const { rows } = await backend.load();
    expect(rows.map((r) => r.company)).toEqual(["Acme", "Globex", "Initech"]);
    expect(batches(api)).toHaveLength(0);
  });

  it("a failed load-time sort warns and returns the rows unsorted; a 403 stops further tries", async () => {
    const { api, backend } = setup(
      unsorted(),
      {},
      { formatOnLoad: false, sortOnLoad: true },
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    api.failOn(":batchUpdate", 403);
    const { rows } = await backend.load();
    expect(rows.map((r) => r.company)).toEqual(["Acme", "Globex", "Initech"]);
    expect(warn).toHaveBeenCalled();
    await backend.load();
    expect(batches(api)).toHaveLength(1);
  });
});

describe("formulas and undoStatus (board HLD §8.2, §8.3)", () => {
  const FORMULA_PATH = (c: { path: string }) => c.path.includes("/values/");
  const notesTables = (): TrackerTables => seedTables();
  const NOTES = STANDARD_COLUMNS.indexOf("Notes");

  it("load reads formulas in parallel", async () => {
    const api = createFakeSheetsApi(notesTables());
    api.setFormula(2, NOTES, "=A3&B3");
    let formulaStarted: () => void = () => {};
    const started = new Promise<void>((r) => (formulaStarted = r));
    const gated: typeof fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("/values/")) formulaStarted();
      // The batchGet cannot answer until the formula read has been sent.
      if (url.includes("values:batchGet")) await started;
      return api.fetch(input, init);
    };
    const { client } = clientFor(gated);
    const backend = new SheetsBackend(client, api.spreadsheetId, {
      today: () => TODAY,
    });
    const res = await backend.load();
    expect(res.mainTabId).toBe(api.sheetId("Tracker"));
    expect(res.rows.find((r) => r.company === "Acme")?.formulas).toEqual([
      "Notes",
    ]);
    expect(res.rows.find((r) => r.company === "Globex")?.formulas).toBe(
      undefined,
    );
    const render = api.calls.find(FORMULA_PATH)?.query.valueRenderOption;
    expect(render).toEqual(["FORMULA"]);
  });

  it("formula read failure still loads", async () => {
    const { api, backend } = setup(notesTables(), {}, {});
    api.setFormula(2, NOTES, "=A3");
    api.failOn(`/values/${encodeURIComponent(quoteTitle("Tracker"))}`, 403);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await backend.load();
    expect(res.rows).toHaveLength(2);
    expect(res.rows.every((r) => r.formulas === undefined)).toBe(true);
  });

  it("read-only load skips the formula read", async () => {
    const { api, backend } = setup();
    await backend.load();
    expect(api.calls.some(FORMULA_PATH)).toBe(false);
  });

  it("writes ask for formulas even on a read-only backend", async () => {
    const { api, backend } = setup(notesTables());
    api.setFormula(2, NOTES, "=A3");
    await expect(
      backend.updateCells(
        { key: rowKey("Acme", "Engineer"), rowNumber: 3 },
        { Notes: "x" },
        {},
      ),
    ).rejects.toMatchObject({ code: "FormulaCell" });
    expect(api.calls.filter((c) => c.path.endsWith(":batchUpdate"))).toEqual(
      [],
    );
  });

  it.each([
    [403, "Forbidden"],
    [429, "RateLimited"],
  ])(
    "a failed formula read (%s) fails updateCells without writing",
    async (status, code) => {
      const { api, backend } = setup(notesTables());
      api.setFormula(2, NOTES, "=A3");
      for (let n = 0; n < 5; n++)
        // outlasts the client's GET retries
        api.failOn(
          `/values/${encodeURIComponent(quoteTitle("Tracker"))}`,
          status,
        );
      await expect(
        backend.updateCells(
          { key: rowKey("Acme", "Engineer"), rowNumber: 3 },
          { Notes: "x" },
          {},
        ),
      ).rejects.toMatchObject({ code });
      expect(api.calls.some((c) => c.path.endsWith(":batchUpdate"))).toBe(
        false,
      );
    },
  );

  it("undoStatus does not read formulas", async () => {
    const { api, backend } = setup();
    const moved = await backend.setStatus(
      { key: rowKey("Globex", "Designer"), rowNumber: 2 },
      "Tech interview",
      ["Saved"],
    );
    api.calls.length = 0;
    await backend.undoStatus(moved.ref, moved.transition.undo, "2026-11-18", [
      "Tech interview",
    ]);
    expect(api.calls.some(FORMULA_PATH)).toBe(false);
  });

  it("a sort on load keeps the formula marks with their rows", async () => {
    const t = seedTables();
    t.main = [HEADER, t.main[2] as never, t.main[1] as never]; // Acme above Globex: unsorted
    const api = createFakeSheetsApi(t);
    api.setFormula(1, NOTES, "=A2"); // Acme's Notes
    const { client } = clientFor(api.fetch);
    const backend = new SheetsBackend(client, api.spreadsheetId, {
      today: () => TODAY,
      formatOnLoad: true,
      sortOnLoad: true,
    });
    const res = await backend.load();
    expect(res.rows.map((r) => r.company)).toEqual(["Globex", "Acme"]);
    expect(res.rows[1]?.formulas).toEqual(["Notes"]);
    expect(res.rows[0]?.formulas).toBeUndefined();
  });

  it("undoStatus is one batchUpdate with the row moves", async () => {
    const { api, backend } = setup();
    const moved = await backend.setStatus(
      { key: rowKey("Globex", "Designer"), rowNumber: 2 },
      "Tech interview",
      ["Saved"],
    );
    api.calls.length = 0;
    const back = await backend.undoStatus(
      moved.ref,
      moved.transition.undo,
      "2026-11-18",
      ["Tech interview"],
    );
    const updates = api.calls.filter((c) => c.path.endsWith(":batchUpdate"));
    expect(updates).toHaveLength(1);
    const reqs = (updates[0]?.body as { requests: object[] }).requests;
    expect(reqs.some((r) => "updateCells" in r)).toBe(true);
    expect(reqs.some((r) => "moveDimension" in r)).toBe(true);
    expect(back.rowNumber).toBe(2);
    expect(api.tables().main[1]?.[0]).toBe("Globex");
  });
});

describe("typed user cells (board HLD §8.3)", () => {
  const VALUES_PATH = (c: { path: string }) => c.path.includes("/values/");
  const DUE = HEADER.length; // user column after the standard ones
  const DATE = 46372; // 2026-12-31 as a serial
  const dueTables = (): TrackerTables => {
    const t = seedTables();
    t.main = [
      [...HEADER, "Due"],
      [...(t.main[1] as never[]), DATE], // Globex
      [...(t.main[2] as never[]), "later"], // Acme
    ];
    return t;
  };
  const GLOBEX = { key: rowKey("Globex", "Designer"), rowNumber: 2 };

  it("reads a date cell as the text the sheet shows and marks it typed", async () => {
    const { api, backend } = setup(dueTables());
    api.setShown(1, DUE, "12/31/2026");
    const { rows } = await backend.load();
    const globex = rows.find((r) => r.company === "Globex");
    expect(globex?.extra.Due).toBe("12/31/2026");
    expect(globex?.typed).toEqual(["Due"]);
    const acme = rows.find((r) => r.company === "Acme");
    expect(acme?.extra.Due).toBe("later");
    expect(acme?.typed).toBeUndefined();
    const render = api.calls.filter(VALUES_PATH).map((c) => c.query);
    expect(render).toEqual([
      expect.objectContaining({ valueRenderOption: ["FORMATTED_VALUE"] }),
    ]);
  });

  it("reads a boolean cell as TRUE and marks it typed", async () => {
    const t = dueTables();
    t.main = t.main.map((r, i) => (i === 2 ? [...r.slice(0, DUE), true] : r)); // Acme's Due holds a boolean
    const { backend } = setup(t);
    const { rows } = await backend.load();
    const acme = rows.find((r) => r.company === "Acme");
    expect(acme?.extra.Due).toBe("TRUE");
    expect(acme?.typed).toEqual(["Due"]);
  });

  it("a failed formatted read still loads and marks the cell with the raw text", async () => {
    const { api, backend } = setup(dueTables());
    api.setShown(1, DUE, "12/31/2026");
    api.failOn(`/values/${encodeURIComponent(quoteTitle("Tracker"))}`, 403);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { rows } = await backend.load();
    const globex = rows.find((r) => r.company === "Globex");
    expect(globex?.extra.Due).toBe(String(DATE));
    expect(globex?.typed).toEqual(["Due"]);
  });

  it("makes no extra read without user columns or without typed cells", async () => {
    const plain = setup();
    await plain.backend.load();
    expect(plain.api.calls.some(VALUES_PATH)).toBe(false);
    const t = dueTables();
    t.main = t.main.map((r, i) => (i === 1 ? [...r.slice(0, DUE), "x"] : r));
    const texts = setup(t);
    await texts.backend.load();
    expect(texts.api.calls.some(VALUES_PATH)).toBe(false);
  });

  it("does not mark the tracker's own columns", async () => {
    const { backend } = setup(dueTables());
    const { rows } = await backend.load();
    expect(
      rows.every((r) => r.typed === undefined || r.typed[0] === "Due"),
    ).toBe(true);
    expect(rows.find((r) => r.company === "Globex")?.updatedOn).toBe(
      "2026-03-02",
    );
  });

  it("updateCells refuses a typed cell, writes nothing, and allows its neighbours", async () => {
    const { api, backend } = setup(dueTables());
    api.setShown(1, DUE, "12/31/2026");
    await expect(
      backend.updateCells(GLOBEX, { Due: "soon" }, {}),
    ).rejects.toMatchObject({
      code: "TypedCell",
      message:
        "This cell holds a number or a date in the sheet. Edit it there.",
    });
    expect(api.calls.some((c) => c.path.endsWith(":batchUpdate"))).toBe(false);
    await backend.updateCells(GLOBEX, { Notes: "hi" }, {});
    expect(api.tables().main[1]?.[STANDARD_COLUMNS.indexOf("Notes")]).toBe(
      "hi",
    );
  });

  it("an expected check on a typed cell compares the displayed text", async () => {
    const { api, backend } = setup(dueTables());
    api.setShown(1, DUE, "12/31/2026");
    await expect(
      backend.updateCells(GLOBEX, { Notes: "hi" }, { Due: "12/31/2026" }),
    ).resolves.toEqual(GLOBEX);
    await expect(
      backend.updateCells(GLOBEX, { Notes: "yo" }, { Due: String(DATE) }),
    ).rejects.toMatchObject({
      code: "Conflict",
      current: { Due: "12/31/2026" },
    });
  });

  it("a save reads the typed marks without the shown text; a load and an expected on an unchanged typed cell still read it", async () => {
    const { api, backend } = setup(dueTables());
    api.setShown(1, DUE, "12/31/2026");
    const shownReads = () =>
      api.calls
        .filter(VALUES_PATH)
        .filter((c) => JSON.stringify(c.query).includes("FORMATTED_VALUE"))
        .length;
    await backend.load();
    expect(shownReads()).toBe(1);
    await backend.updateCells(GLOBEX, { Notes: "hi" }, { Notes: "" });
    expect(shownReads()).toBe(1);
    await expect(
      backend.updateCells(GLOBEX, { Due: "soon" }, { Due: "stale" }),
    ).rejects.toMatchObject({ code: "TypedCell" });
    expect(shownReads()).toBe(1);
    await backend.updateCells(GLOBEX, { Notes: "yo" }, { Due: "12/31/2026" });
    expect(shownReads()).toBe(2);
  });

  it("a sort on load keeps the typed marks with their rows", async () => {
    const t = dueTables();
    t.main = [t.main[0] as never, t.main[2] as never, t.main[1] as never]; // Acme above Globex: unsorted
    const api = createFakeSheetsApi(t);
    api.setShown(2, DUE, "12/31/2026"); // Globex, still at row index 2 before the sort
    const { client } = clientFor(api.fetch);
    const backend = new SheetsBackend(client, api.spreadsheetId, {
      today: () => TODAY,
      formatOnLoad: true,
      sortOnLoad: true,
    });
    const res = await backend.load();
    expect(res.rows.map((r) => r.company)).toEqual(["Globex", "Acme"]);
    expect(res.rows[0]?.typed).toEqual(["Due"]);
    expect(res.rows[0]?.extra.Due).toBe("12/31/2026");
    expect(res.rows[1]?.typed).toBeUndefined();
  });
});
