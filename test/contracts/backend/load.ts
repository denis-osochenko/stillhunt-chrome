import { describe, expect, it } from "vitest";
import { toLocalDate } from "@/tracker/dates";
import type { TrackerTables } from "@/tracker/parse";
import { updateCells } from "@/backends/ops/row-ops";
import { setStatus, type CellEdit } from "@/backends/ops/table-ops";
import {
  type ContractCtx,
  cellText,
  CONTRACT_TODAY,
  expectTrackerError,
  historyTables,
  ref,
} from "./harness";

export function loadGroups(ctx: ContractCtx): void {
  const { setup } = ctx;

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
      const { edits } = updateCells(docOf(await h.read()), target, changes, {});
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
      t.statuses = [...(t.statuses ?? []), ["Phone call", "Offer", "#ABCDEF"]];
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
      await expectTrackerError(
        h.backend.load(),
        h.noColumns ?? "SchemaInvalid",
      );
    });
  });
}
