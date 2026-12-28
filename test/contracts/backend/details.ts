import { describe, expect, it } from "vitest";
import { PREDEFINED_DETAILS, seedDetailsTable } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import {
  baseTables,
  type ContractCtx,
  NEW_ROW,
  normTable,
  normTables,
} from "./harness";

/** A My details tab edited by hand: an extra column, a row without a name, a repeated name. */
const byHand = (): Cell[][] => [
  ["Name", "Value", "Where"],
  ["Phone", "+48 555 010 199", "mobile"],
  ["", "left over", "ignored"],
  ["GitHub", "https://github.example/alex"],
  ["github", "a repeat", "ignored too"],
  ["Website", ""],
];

const withDetails = (details: Cell[][]) => ({ ...baseTables(), details });

export function detailsGroups(ctx: ContractCtx): void {
  const { setup, expectRefused } = ctx;

  describe("My details: reading", () => {
    it("a tracker without the tab loads the predefined names, and loading writes nothing", async () => {
      const h = await setup();
      const before = normTables(await h.read());
      const { details } = await h.backend.load();
      expect(details).toEqual(
        PREDEFINED_DETAILS.map((name) => ({ name, value: "" })),
      );
      expect((await h.read()).details).toBeUndefined();
      expect(normTables(await h.read())).toEqual(before);
    });

    it("ensureSchema and ensureFormatting never add the tab", async () => {
      const h = await setup();
      await h.backend.ensureSchema();
      await h.backend.ensureFormatting();
      expect((await h.read()).details).toBeUndefined();
    });

    it("a header-only tab loads no details and stays as it is", async () => {
      const h = await setup(withDetails([["Name", "Value"]]));
      expect((await h.backend.load()).details).toEqual([]);
      expect(normTable((await h.read()).details)).toEqual([["Name", "Value"]]);
    });

    it("a tab edited by hand loads in row order, without nameless rows and repeats", async () => {
      const h = await setup(withDetails(byHand()));
      expect((await h.backend.load()).details).toEqual([
        { name: "Phone", value: "+48 555 010 199" },
        { name: "GitHub", value: "https://github.example/alex" },
        { name: "Website", value: "" },
      ]);
    });

    it("adding a job leaves the tab untouched", async () => {
      const h = await setup(withDetails(byHand()));
      await h.backend.insertRow(NEW_ROW);
      expect(normTable((await h.read()).details)).toEqual(normTable(byHand()));
    });
  });

  describe("My details: the first change", () => {
    it("creates the tab with the predefined names and that change", async () => {
      const h = await setup();
      const result = await h.backend.changeDetail({
        kind: "value",
        name: "Phone",
        value: "+48 555 010 199",
      });
      expect(result).toBeNull();
      const want = seedDetailsTable();
      (want[3] as string[])[1] = "+48 555 010 199";
      expect(normTable((await h.read()).details)).toEqual(normTable(want));
      expect((await h.backend.load()).details).toContainEqual({
        name: "Phone",
        value: "+48 555 010 199",
      });
    });

    it("fills a completely blank tab the same way", async () => {
      const h = await setup(withDetails([]));
      await h.backend.changeDetail({
        kind: "add",
        name: "Portfolio",
        value: "",
      });
      expect(normTable((await h.read()).details)).toEqual(
        normTable([...seedDetailsTable(), ["Portfolio"]]),
      );
    });

    it("leaves the rest of the tracker as it was", async () => {
      const h = await setup();
      const rest = async () => ({ ...normTables(await h.read()), details: [] });
      const before = await rest();
      await h.backend.changeDetail({ kind: "remove", name: "Email" });
      expect(await rest()).toEqual(before);
    });
  });

  describe("My details: changes", () => {
    it("a value, a name, an add, a remove and its undo leave extra columns and ignored rows unchanged", async () => {
      const h = await setup(withDetails(byHand()));
      const want = byHand();

      await h.backend.changeDetail({
        kind: "value",
        name: "Website",
        value: "https://alex.example",
      });
      (want[5] as Cell[])[1] = "https://alex.example";
      expect(normTable((await h.read()).details)).toEqual(normTable(want));

      await h.backend.changeDetail({
        kind: "rename",
        name: "Phone",
        to: "Mobile",
      });
      (want[1] as Cell[])[0] = "Mobile";
      expect(normTable((await h.read()).details)).toEqual(normTable(want));

      await h.backend.changeDetail({
        kind: "add",
        name: "Portfolio",
        value: "p",
      });
      want.push(["Portfolio", "p"]);
      expect(normTable((await h.read()).details)).toEqual(normTable(want));

      const removed = await h.backend.changeDetail({
        kind: "remove",
        name: "Mobile",
      });
      expect(removed?.row).toBe(1);
      expect(normTable((await h.read()).details)).toEqual(
        normTable(want.filter((_, i) => i !== 1)),
      );

      await h.backend.changeDetail({
        kind: "restore",
        row: removed?.row ?? 0,
        cells: removed?.cells ?? [],
      });
      expect(normTable((await h.read()).details)).toEqual(normTable(want));
      expect((await h.backend.load()).details).toEqual([
        { name: "Mobile", value: "+48 555 010 199" },
        { name: "GitHub", value: "https://github.example/alex" },
        { name: "Website", value: "https://alex.example" },
        { name: "Portfolio", value: "p" },
      ]);
    });

    it.each(["+48 555 010 199", "0048555", "=1+1", "12345", "2026-01-05"])(
      "the value %s is stored as text and comes back unchanged",
      async (value) => {
        const h = await setup(withDetails(byHand()));
        await h.backend.changeDetail({ kind: "value", name: "Website", value });
        const cell = (await h.read()).details?.[5]?.[1];
        expect(cell).toBe(value);
        expect((await h.backend.load()).details).toContainEqual({
          name: "Website",
          value,
        });
      },
    );

    it("a change goes to the row that has the name now", async () => {
      const moved = byHand();
      moved.splice(1, 0, ["Email", "a@example.test"]); // a row added by hand above Phone
      const h = await setup(withDetails(moved));
      await h.backend.changeDetail({
        kind: "value",
        name: "Phone",
        value: "1",
      });
      expect((await h.read()).details?.[2]?.slice(0, 2)).toEqual([
        "Phone",
        "1",
      ]);
    });

    it("refuses a change of a name no row has with RowNotFound", async () => {
      const h = await setup(withDetails(byHand()));
      const err = await expectRefused(
        h,
        () =>
          h.backend.changeDetail({ kind: "value", name: "Email", value: "x" }),
        "RowNotFound",
      );
      expect(err.message).toBe("“Email” is no longer in your sheet.");
    });

    it("Undo puts back the first of two rows with one name, and the repeat is ignored again", async () => {
      const h = await setup(withDetails(byHand()));
      const removed = await h.backend.changeDetail({
        kind: "remove",
        name: "GitHub",
      });
      // The repeat counts while the first row is gone.
      expect((await h.backend.load()).details).toContainEqual({
        name: "github",
        value: "a repeat",
      });
      if (removed === null) throw new Error("no removed row");
      await h.backend.changeDetail({ kind: "restore", ...removed });
      expect(normTable((await h.read()).details)).toEqual(normTable(byHand()));
      expect((await h.backend.load()).details).toContainEqual({
        name: "GitHub",
        value: "https://github.example/alex",
      });
    });

    it("a row takes another casing of its own name beside an ignored repeat", async () => {
      const h = await setup(withDetails(byHand()));
      await h.backend.changeDetail({
        kind: "rename",
        name: "GitHub",
        to: "Github",
      });
      const want = byHand();
      (want[3] as Cell[])[0] = "Github";
      expect(normTable((await h.read()).details)).toEqual(normTable(want));
    });

    it("refuses a taken name with Duplicate and an empty one with SchemaInvalid", async () => {
      const h = await setup(withDetails(byHand()));
      await expectRefused(
        h,
        () =>
          h.backend.changeDetail({
            kind: "rename",
            name: "Phone",
            to: " WEBSITE ",
          }),
        "Duplicate",
      );
      await expectRefused(
        h,
        () => h.backend.changeDetail({ kind: "add", name: "  ", value: "v" }),
        "SchemaInvalid",
      );
    });
  });
}
