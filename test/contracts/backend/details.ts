import { describe, expect, it } from "vitest";
import { PREDEFINED_DETAILS, type DetailChange } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { baseTables, type ContractCtx, normTable } from "./harness";

const HEAD: Cell[] = ["Name", "Value"];
const SEEDED = [HEAD, ...PREDEFINED_DETAILS.map((name) => [name])];
/** A tab edited by hand: an extra column, a nameless row and a repeated name. */
const handEdited = (): Cell[][] => [
  ["Name", "Value", "Where"],
  ["Phone", "+48 1", "cv"],
  ["", "no name", "x"],
  ["Email", "a@b.example", ""],
  [" phone ", "ignored", "old"],
  ["GitHub", "g", "y"],
];

export function detailsGroups(ctx: ContractCtx): void {
  const { setup, expectRefused } = ctx;
  const withTab = (details?: Cell[][]) =>
    setup({ ...baseTables(), ...(details ? { details } : {}) });
  const tab = async (h: Awaited<ReturnType<typeof setup>>) =>
    normTable((await h.read()).details);

  describe("My details", () => {
    it("load reads the rows that count, in sheet order", async () => {
      const h = await withTab(handEdited());
      expect((await h.backend.load()).schema.details).toEqual([
        { name: "Phone", value: "+48 1" },
        { name: "Email", value: "a@b.example" },
        { name: "GitHub", value: "g" },
      ]);
    });

    it("load leaves a missing or blank tab out and keeps a header-only one empty", async () => {
      expect(
        (await (await withTab()).backend.load()).schema,
      ).not.toHaveProperty("details");
      const blank = await withTab([["", " "], [""]]);
      expect((await blank.backend.load()).schema).not.toHaveProperty("details");
      expect(await tab(blank)).toEqual([]);
      const empty = await withTab([HEAD]);
      expect((await empty.backend.load()).schema.details).toEqual([]);
    });

    it.each([
      ["missing", undefined],
      ["blank", [["", ""], [" "]]],
    ] as const)(
      "the first change on a %s tab writes the predefined names and the change",
      async (_what, details) => {
        const h = await withTab(details?.map((r) => [...r]));
        await h.backend.changeDetail({
          kind: "setValue",
          name: "Phone",
          value: "+48 555",
        });
        const want = SEEDED.map((r) =>
          r[0] === "Phone" ? [...r, "+48 555"] : r,
        );
        expect(await tab(h)).toEqual(want);
        expect((await h.backend.load()).schema.details).toContainEqual({
          name: "Phone",
          value: "+48 555",
        });
      },
    );

    it("a header-only tab stays empty until a detail is added", async () => {
      const h = await withTab([HEAD]);
      await h.backend.changeDetail({ kind: "add", name: "Fax", value: "" });
      expect(await tab(h)).toEqual([HEAD, ["Fax"]]);
    });

    it("every kind of change leaves the rest of the tab alone", async () => {
      const h = await withTab(handEdited());
      const b = h.backend;
      const want = handEdited().map((r) => r.map(String));
      await b.changeDetail({ kind: "setValue", name: "phone", value: "0048" });
      want[1] = ["Phone", "0048", "cv"];
      expect(await tab(h)).toEqual(normTable(want));
      await b.changeDetail({ kind: "rename", name: "Email", to: "Mail" });
      want[3] = ["Mail", "a@b.example", ""];
      expect(await tab(h)).toEqual(normTable(want));
      await b.changeDetail({ kind: "add", name: "Site", value: "=1+1" });
      want.push(["Site", "=1+1"]);
      expect(await tab(h)).toEqual(normTable(want));
      const removed = await b.changeDetail({ kind: "remove", name: "GitHub" });
      expect(await tab(h)).toEqual(
        normTable(want.filter((r) => r[0] !== "GitHub")),
      );
      if (removed === null) throw new Error("nothing removed");
      expect(removed).toMatchObject({ name: "GitHub", value: "g" });
      await b.changeDetail({ kind: "restore", detail: removed });
      expect(await tab(h)).toEqual(normTable(want));
    });

    it("says before sending a removal or a restore how to try it again, and that try writes nothing twice", async () => {
      const h = await withTab(handEdited());
      const whole = await tab(h);
      const retries: DetailChange[] = [];
      /** The tab when each retry was handed over. */
      const before: unknown[] = [];
      const send = (change: DetailChange) =>
        h.backend.changeDetail(change, async (retry) => {
          before.push(await tab(h));
          retries.push(retry);
        });
      // The name is repeated further down.
      const detail = await send({ kind: "remove", name: "Phone" });
      if (detail === null) throw new Error("nothing removed");
      const without = await tab(h);
      expect(await send(retries[0] as DetailChange)).toEqual(detail);
      expect(await tab(h)).toEqual(without);
      await send({ kind: "restore", detail });
      expect(await tab(h)).toEqual(whole);
      expect(await send(retries[1] as DetailChange)).toBeNull();
      expect(await tab(h)).toEqual(whole);
      expect(before).toEqual([whole, without]);
      await send({ kind: "setValue", name: "Phone", value: "1" });
      expect(retries).toHaveLength(2);
    });

    it("stores values as text", async () => {
      const h = await withTab([HEAD, ["A", ""]]);
      for (const value of ["+1", "007", "=SUM(1)", "2026-01-02", "12.50"]) {
        await h.backend.changeDetail({ kind: "setValue", name: "A", value });
        expect((await h.read()).details?.[1]?.[1]).toBe(value);
        expect((await h.backend.load()).schema.details).toEqual([
          { name: "A", value },
        ]);
      }
    });

    it("refuses a used name, an empty one and a missing row, writing nothing", async () => {
      const h = await withTab(handEdited());
      const dup = await expectRefused(
        h,
        () =>
          h.backend.changeDetail({ kind: "add", name: " github", value: "" }),
        "Duplicate",
      );
      expect(dup.message).toBe("“GitHub” is already in the list.");
      await expectRefused(
        h,
        () =>
          h.backend.changeDetail({ kind: "rename", name: "Phone", to: " " }),
        "SchemaInvalid",
      );
      const gone = await expectRefused(
        h,
        () =>
          h.backend.changeDetail({ kind: "setValue", name: "Fax", value: "1" }),
        "RowNotFound",
      );
      expect(gone.message).toBe("“Fax” is no longer in your sheet.");
    });

    it("a job is added without touching the tab", async () => {
      const h = await withTab(handEdited());
      await h.backend.insertRow({
        company: "Umbrella",
        title: "Researcher",
        status: "Saved",
      });
      expect(await tab(h)).toEqual(normTable(handEdited()));
    });
  });
}
