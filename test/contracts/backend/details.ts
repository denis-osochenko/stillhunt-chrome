import { describe, expect, it } from "vitest";
import {
  FIRST_TRY,
  type DetailContext,
  type DetailOp,
  type RemovedRow,
} from "@/backends/ops/detail-ops";
import { PREDEFINED_DETAILS, seedDetailsTable } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { baseTables, normTable, normTables, type ContractCtx } from "./harness";

const TABLE: Cell[][] = [
  ["Name", "Value", "Note"],
  ["Phone", "+48 555", "mine"],
  ["", "ignored", "x"],
  ["GitHub", "gh", ""],
  ["github", "second", "y"],
  ["Email", "", "z"],
];

/** The context of a retry, and of a first try that remembers the row it removed. */
export const keeping = (): DetailContext & { rows: RemovedRow[] } => {
  const rows: RemovedRow[] = [];
  return {
    ...FIRST_TRY,
    rows,
    starting: async (row) => {
      if (row) rows.push(structuredClone(row));
    },
  };
};
const setValue = (name: string, text: string): DetailOp => ({
  type: "editDetail",
  name,
  field: "value",
  text,
});
const rename = (name: string, text: string): DetailOp => ({
  type: "editDetail",
  name,
  field: "name",
  text,
});
const remove = (name: string): DetailOp => ({
  type: "removeDetail",
  name,
  token: "t",
});
export const restoreOf = (row: RemovedRow | undefined): DetailOp => {
  if (row === undefined) throw new Error("no row was kept");
  return {
    type: "restoreDetail",
    token: "t",
    name: row.name,
    value: row.value,
    after: row.above?.name ?? null,
    row,
  };
};

export function detailsGroups(ctx: ContractCtx): void {
  const { setup, expectRefused } = ctx;
  const withDetails = (details?: Cell[][]) =>
    setup({ ...baseTables(), ...(details ? { details } : {}) });

  describe("My details", () => {
    it("loads the details in sheet order, first of a repeated name", async () => {
      const h = await withDetails(TABLE);
      expect((await h.backend.load()).details).toEqual([
        { name: "Phone", value: "+48 555" },
        { name: "GitHub", value: "gh" },
        { name: "Email", value: "" },
      ]);
    });

    it("loads the predefined names while the tab is missing or blank, and never writes it", async () => {
      for (const details of [undefined, [], [["", ""]]]) {
        const h = await withDetails(details);
        const names = (await h.backend.load()).details.map((d) => d.name);
        expect(names).toEqual(PREDEFINED_DETAILS);
        await h.backend.ensureSchema();
        await h.backend.ensureFormatting();
        const t = await h.read();
        expect(normTable(t.details)).toEqual([]);
        if (details === undefined) expect(t.details).toBeUndefined();
      }
    });

    it.each([
      ["missing", undefined],
      ["blank", [["", " "]]],
    ])(
      "the first change on a %s tab writes the predefined names and the change",
      async (_, details) => {
        const h = await withDetails(details);
        await h.backend.changeDetails(setValue("Phone", "+48 555"));
        const t = await h.read();
        expect(normTable(t.details)).toEqual(
          normTable(
            seedDetailsTable().map((r) =>
              r[0] === "Phone" ? ["Phone", "+48 555"] : r,
            ),
          ),
        );
        expect(normTables({ ...t, details: [] })).toEqual(
          normTables({ ...baseTables(), details: [] }),
        );
        expect((await h.backend.load()).details[2]).toEqual({
          name: "Phone",
          value: "+48 555",
        });
      },
    );

    it("a header-only tab stays empty and gets only what is added", async () => {
      const h = await withDetails([["Name", "Value"]]);
      expect((await h.backend.load()).details).toEqual([]);
      await h.backend.changeDetails({
        type: "addDetail",
        name: "Fax",
        value: "007",
      });
      expect(normTable((await h.read()).details)).toEqual([
        ["Name", "Value"],
        ["Fax", "007"],
      ]);
    });

    it("changes one cell and leaves everything else", async () => {
      const h = await withDetails(TABLE);
      await h.backend.changeDetails(setValue("GITHUB", "=1+1"));
      await h.backend.changeDetails(rename("Phone", "Mobile"));
      const want = structuredClone(TABLE);
      want[1] = ["Mobile", "+48 555", "mine"];
      want[3] = ["GitHub", "=1+1", ""];
      expect(normTable((await h.read()).details)).toEqual(normTable(want));
    });

    it("adds after the last row", async () => {
      const h = await withDetails(TABLE);
      await h.backend.changeDetails({
        type: "addDetail",
        name: "Fax",
        value: "",
      });
      expect(normTable((await h.read()).details)).toEqual(
        normTable([...TABLE, ["Fax"]]),
      );
    });

    it.each(["Phone", "GitHub", "Email"])(
      "removes the row of %s whole, and puts it back as it was",
      async (name) => {
        const h = await withDetails(TABLE);
        const ctx = keeping();
        await h.backend.changeDetails(remove(name), ctx);
        expect(normTable((await h.read()).details)).toEqual(
          normTable(TABLE.filter((r) => r[0] !== name)),
        );
        await h.backend.changeDetails(restoreOf(ctx.rows[0]));
        expect(normTable((await h.read()).details)).toEqual(normTable(TABLE));
      },
    );

    it("removes and restores the last detail", async () => {
      const table = [
        ["Name", "Value"],
        ["A", "1"],
      ];
      const h = await withDetails(table);
      const ctx = keeping();
      await h.backend.changeDetails(remove("A"), ctx);
      expect((await h.backend.load()).details).toEqual([]);
      await h.backend.changeDetails(restoreOf(ctx.rows[0]));
      expect(normTable((await h.read()).details)).toEqual(table);
    });

    it("a first change that removes a predefined name can be undone", async () => {
      const h = await withDetails();
      const ctx = keeping();
      await h.backend.changeDetails(remove("Email"), ctx);
      expect((await h.backend.load()).details.map((d) => d.name)).not.toContain(
        "Email",
      );
      await h.backend.changeDetails(restoreOf(ctx.rows[0]));
      expect((await h.backend.load()).details.map((d) => d.name)).toEqual(
        PREDEFINED_DETAILS,
      );
    });

    it("deletes nothing when the row cannot be kept", async () => {
      const h = await withDetails(TABLE);
      const ctx = {
        ...FIRST_TRY,
        starting: () => Promise.reject(new Error("quota")),
      };
      await expect(
        h.backend.changeDetails(remove("GitHub"), ctx),
      ).rejects.toThrow("quota");
      expect(normTable((await h.read()).details)).toEqual(normTable(TABLE));
    });

    it("refuses without writing", async () => {
      const h = await withDetails(TABLE);
      const refuse = (op: DetailOp, code: "RowNotFound" | "Duplicate") =>
        expectRefused(h, () => h.backend.changeDetails(op), code);
      await refuse(setValue("Fax", "1"), "RowNotFound");
      await refuse(remove("Fax"), "RowNotFound");
      await refuse(rename("Email", "phone"), "Duplicate");
      await refuse(
        { type: "addDetail", name: "EMAIL", value: "" },
        "Duplicate",
      );
      const missing = await withDetails();
      await expectRefused(
        missing,
        () => missing.backend.changeDetails(setValue("Fax", "1")),
        "RowNotFound",
      );
      expect((await missing.read()).details).toBeUndefined();
    });

    it("writes nothing on a retry of a change that was made", async () => {
      const h = await withDetails(TABLE);
      const ctx = keeping();
      const retry = async (op: DetailOp, first: DetailContext = FIRST_TRY) => {
        await h.backend.changeDetails(op, first);
        const after = normTable((await h.read()).details);
        await h.backend.changeDetails(op, {
          ...FIRST_TRY,
          started: true,
          removed: ctx.rows[0] ?? null,
        });
        expect(normTable((await h.read()).details)).toEqual(after);
      };
      await retry(setValue("Email", "a@b.c"));
      await retry(rename("Email", "Mail"));
      await retry({ type: "addDetail", name: "Fax", value: "1" });
      await retry(remove("GitHub"), ctx);
      await retry(restoreOf(ctx.rows[0]));
    });
  });
}
