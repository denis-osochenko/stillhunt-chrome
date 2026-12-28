import { describe, expect, it } from "vitest";
import { SEED_CATEGORIES, categoriesTable } from "@/tracker/categories";
import { rowKey } from "@/tracker/keys";
import { SEED_LABELS } from "@/tracker/labels";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import { runBackendContract } from "@@/test/contracts/backend/suite";
import { TrackerError } from "@/errors";
import { MemoryBackend } from "./memory";
import type { TrackerDocument } from "./ops/table-ops";
import type { RowRef } from "@/tracker/types";
import { runOp } from "./types";

/** Globex Saved above Acme Applied: the order the seed categories give. */
function twoRows(): TrackerDocument {
  return {
    tables: {
      main: [
        ["Company", "Title", "Status", "Added on", "Updated on", "Notes"],
        ["Globex", "Designer", "Saved", "", "2026-03-02", ""],
        ["Acme", "Eng", "Applied", "2026-03-01", "2026-03-01", "n1"],
      ],
      statuses: statusesTable(SEED_LABELS),
      settings: settingsTable({ statusMode: "single" }),
      categories: categoriesTable(SEED_CATEGORIES),
    },
    rules: [],
  };
}

runBackendContract("memory", async (seed) => {
  const backend = new MemoryBackend(
    {
      tables: {
        main: structuredClone(seed.tables.main),
        statuses: structuredClone(seed.tables.statuses ?? []),
        settings: structuredClone(seed.tables.settings ?? []),
        categories: structuredClone(seed.tables.categories ?? []),
      },
      rules: [
        ...(seed.userRules ?? []).map((spec) => ({ ours: false, spec })),
        ...(seed.ourRules ?? []).map((spec) => ({ ours: true, spec })),
      ],
      ...(seed.details ? { details: structuredClone(seed.details) } : {}),
    },
    {
      today: () => seed.today,
      ...(seed.formulas ? { formulas: seed.formulas } : {}),
    },
  );
  return {
    backend,
    read: async () => structuredClone(backend.doc.tables),
    readDetails: async () => structuredClone(backend.doc.details),
    readRules: async () => ({
      ours: backend.doc.rules.filter((r) => r.ours).length,
      user: backend.doc.rules.filter((r) => !r.ours).map((r) => String(r.spec)),
    }),
  };
});

describe("MemoryBackend", () => {
  it("failNext makes the next call of any method throw once", async () => {
    const b = new MemoryBackend();
    await b.ensureSchema();
    b.failNext("Offline");
    const err = await b
      .insertRow({ company: "A", title: "B" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TrackerError);
    expect((err as TrackerError).code).toBe("Offline");
    expect((await b.load()).rows).toEqual([]);
    await b.insertRow({ company: "A", title: "B" });
    b.failNext("RateLimited");
    await expect(b.load()).rejects.toMatchObject({ code: "RateLimited" });
    expect((await b.load()).rows).toHaveLength(1);
  });

  it("failNext fails changeDetails and stores nothing", async () => {
    const b = new MemoryBackend(twoRows());
    b.failNext("Offline");
    await expect(
      b.changeDetails({ kind: "setValue", name: "Phone", value: "1" }),
    ).rejects.toMatchObject({ code: "Offline" });
    expect(b.doc.details).toBeUndefined();
  });

  it("undoStatus re-sorts and returns the final row number", async () => {
    const b = new MemoryBackend(twoRows());
    const ref = await b.undoStatus(
      { key: rowKey("Acme", "Eng"), rowNumber: 3 },
      { kind: "restore", previousCell: "Saved" },
      "2026-03-05",
      ["Applied"],
    );
    // Both rows are Saved now; Acme's newer Updated on lifts it to row 2.
    expect(ref).toEqual({ key: rowKey("Acme", "Eng"), rowNumber: 2 });
    const main = b.doc.tables.main;
    expect(main[1]?.slice(0, 5)).toEqual([
      "Acme",
      "Eng",
      "Saved",
      "2026-03-01",
      "2026-03-05",
    ]);
    expect(main[2]?.[0]).toBe("Globex");
  });

  it("load marks formula cells", async () => {
    const b = new MemoryBackend(twoRows(), { formulas: ["1:5"] });
    const { rows } = await b.load();
    expect(rows[0]?.formulas).toEqual(["Notes"]);
    expect(rows[1]?.formulas).toBeUndefined();
  });

  it("marks number cells in user columns typed, following the rows through a re-sort", async () => {
    const doc = twoRows();
    doc.tables.main = doc.tables.main.map((r, i) =>
      i === 0 ? [...r, "Due"] : [...r, i === 1 ? "later" : 46372],
    );
    const b = new MemoryBackend(doc, { today: () => "2026-04-01" });
    const first = await b.load();
    expect(first.rows.map((r) => [r.company, r.typed])).toEqual([
      ["Globex", undefined],
      ["Acme", ["Due"]],
    ]);
    expect(first.rows[1]?.extra.Due).toBe("46372");
    // Acme becomes Saved and newer: it moves above Globex, the mark with it.
    await b.setStatus({ key: rowKey("Acme", "Eng"), rowNumber: 3 }, "Saved", [
      "Applied",
    ]);
    const { rows } = await b.load();
    expect(rows.map((r) => [r.company, r.typed])).toEqual([
      ["Acme", ["Due"]],
      ["Globex", undefined],
    ]);
    await expect(
      b.updateCells(rows[0]?.ref as RowRef, { Due: "x" }, {}),
    ).rejects.toMatchObject({ code: "TypedCell" });
    expect(b.doc.typed).toBeUndefined();
  });

  it("updateCells returns the new ref after a Company change", async () => {
    const b = new MemoryBackend(twoRows());
    const ref = await b.updateCells(
      { key: rowKey("Acme", "Eng"), rowNumber: 3 },
      { Company: "Acme Corp" },
      {},
    );
    // No sort: the row keeps its place under its new key.
    expect(ref).toEqual({ key: rowKey("Acme Corp", "Eng"), rowNumber: 3 });
    expect(b.doc.tables.main[2]?.[0]).toBe("Acme Corp");
  });

  it("today defaults to the local date", async () => {
    const b = new MemoryBackend();
    await b.ensureSchema();
    await b.insertRow({ company: "A", title: "B", status: "Saved" });
    const before = new Date();
    const res = await b.setStatus(
      { key: rowKey("A", "B"), rowNumber: 2 },
      "Applied",
      ["Saved"],
    );
    const pad = (n: number) => String(n).padStart(2, "0");
    const today = `${before.getFullYear()}-${pad(before.getMonth() + 1)}-${pad(before.getDate())}`;
    expect(res.transition.updatedOn).toBe(today);
  });
});

describe("runOp", () => {
  it("dispatches changeDetails and answers its result", async () => {
    const b = new MemoryBackend();
    await b.ensureSchema();
    expect(
      await runOp(b, {
        type: "changeDetails",
        change: { kind: "remove", name: "Email" },
      }),
    ).toEqual({
      removed: { name: "Email", value: "", row: 3, after: "Full name" },
    });
    expect((await b.load()).details?.map((d) => d.name)).not.toContain("Email");
  });

  it("dispatches every WriteOp to the matching method", async () => {
    const b = new MemoryBackend();
    await b.ensureSchema();
    const ref = await runOp(b, {
      type: "insertRow",
      fields: { company: "A", title: "B", status: "Saved" },
    });
    expect(ref).toEqual({ key: rowKey("A", "B"), rowNumber: 2 });
    const res = await runOp(b, {
      type: "setStatus",
      ref: { key: rowKey("A", "B"), rowNumber: 2 },
      label: "Applied",
      expected: ["Saved"],
    });
    expect(res).toMatchObject({ transition: { newCell: "Applied" } });
    await runOp(b, {
      type: "updateCells",
      ref: { key: rowKey("A", "B"), rowNumber: 2 },
      changes: { Notes: "n" },
      expected: {},
    });
    await runOp(b, { type: "setStatusMode", mode: "history" });
    await runOp(b, {
      type: "addLabels",
      defs: [{ label: "Custom", category: "Offer" }],
    });
    await runOp(b, { type: "setSetting", key: "freshHours", value: "24" });
    const { schema, rows } = await b.load();
    expect(schema.settings?.freshHours).toBe("24");
    expect(rows[0]?.notes).toBe("n");
    expect(schema.statusMode).toBe("history");
    expect(schema.labels.some((l) => l.label === "Custom")).toBe(true);
  });
});
