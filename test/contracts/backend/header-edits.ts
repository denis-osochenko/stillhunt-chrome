import { describe, expect, it } from "vitest";
import {
  baseTables,
  cellAt,
  type ContractCtx,
  dateAt,
  historyTables,
  ref,
  settingAt,
} from "./harness";

export function headerEditsGroups(ctx: ContractCtx): void {
  const { setup, expectRefused } = ctx;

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
      t.main = t.main.map((r, i) => (i === 2 ? [...r.slice(0, 6), 46372] : r));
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
      // The noun differs by storage (Sheets: sheet, Excel file); each backend pins its own text.
      expect(err.message).toMatch(
        /^This cell holds a number or a date in the (sheet|file)\. Edit it there\.$/,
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
      t.main = t.main.map((r, i) => (i === 2 ? [...r.slice(0, 6), 46372] : r));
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
}
