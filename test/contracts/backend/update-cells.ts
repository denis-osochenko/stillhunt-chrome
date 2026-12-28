import { describe, expect, it } from "vitest";
import {
  baseTables,
  cellAt,
  type ContractCtx,
  colIndex,
  NEW_ROW,
  normTable,
  ref,
} from "./harness";

export function updateCellsGroups(ctx: ContractCtx): void {
  const { setup, expectRefused } = ctx;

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
      seed.main.splice(2, 0, ["", "Tester", "Saved", "", "2026-03-02", "", ""]);
      const h = await setup(seed);
      await h.backend.updateCells(
        ref("", "Tester", 3),
        { Notes: "x" },
        { Notes: "" },
      );
      expect(cellAt(await h.read(), 3, "Notes")).toBe("x");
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
}
