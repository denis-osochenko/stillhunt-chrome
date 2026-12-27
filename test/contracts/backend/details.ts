/** My details (my-details HLD §5): the same reads and changes on every backend. */
import { describe, expect, it } from "vitest";
import {
  detailsTable,
  SEED_DETAIL_NAMES,
  type DetailChange,
} from "@/tracker/details";
import type { Cell, TrackerTables } from "@/tracker/parse";
import { must } from "../../helpers/must";
import {
  baseTables,
  expectTrackerError,
  NEW_ROW,
  type ContractCtx,
  type ContractHarness,
} from "./harness";

/** The stored cells as they are, not trimmed; only trailing blanks dropped. */
function raw(t: Cell[][] | undefined): string[][] {
  const out = (t ?? []).map((r) => {
    const row = r.map((c) => String(c ?? ""));
    while (row.at(-1) === "") row.pop();
    return row;
  });
  while (out.at(-1)?.length === 0) out.pop();
  return out;
}

const stored = async (h: ContractHarness) => raw((await h.read()).details);

const set = (
  name: string,
  field: "name" | "value",
  text: string,
): DetailChange => ({ kind: "set", name, field, text });
const add = (name: string, value = ""): DetailChange => ({
  kind: "add",
  name,
  value,
});
const remove = (name: string): DetailChange => ({
  kind: "remove",
  name,
  undoId: "u",
});

/** Values a spreadsheet would turn into something else if it parsed them. */
const AWKWARD = [
  "+48 555 010 199",
  "007",
  "=1+1",
  "12.50",
  "2026-12-25",
  "TRUE",
];

/** A hand-edited tab: an extra column, a nameless row and a repeated name. */
export const detailTab = (): Cell[][] => [
  ["Note", "Name", "Value"],
  ["keep", "Email", "alex@example.com"],
  ["nameless", "", "lost"],
  ["", "GitHub", "https://github.com/alex-example"],
  ["repeat", "email", "second"],
  ["", "Website", ""],
];

export const withDetails = (
  details: Cell[][] = detailTab(),
): TrackerTables => ({
  ...baseTables(),
  details,
});

export function detailsGroups(ctx: ContractCtx): void {
  const { setup } = ctx;

  describe("details: load", () => {
    it.each([
      ["a missing tab", undefined, null],
      ["a blank tab", [["", ""], [""]], null],
      ["a tab with only its header", [["Name", "Value"]], []],
    ])("answers for %s", async (_case, table, details) => {
      const h = await setup(table ? withDetails(table) : baseTables());
      expect((await h.backend.load()).details).toEqual(details);
    });

    it("reads a hand-edited tab by its rules, in row order", async () => {
      const h = await setup(withDetails());
      expect((await h.backend.load()).details).toEqual([
        { name: "Email", value: "alex@example.com" },
        { name: "GitHub", value: "https://github.com/alex-example" },
        { name: "Website", value: "" },
      ]);
    });

    it("reads a new tracker's tab as the predefined names", async () => {
      const h = await setup(
        withDetails([["Name", "Value"], ...SEED_DETAIL_NAMES.map((n) => [n])]),
      );
      expect((await h.backend.load()).details).toEqual(
        SEED_DETAIL_NAMES.map((name) => ({ name, value: "" })),
      );
    });
  });

  describe("details: what never writes the tab", () => {
    const ops = async (h: Awaited<ReturnType<ContractCtx["setup"]>>) => {
      await h.backend.load();
      await h.backend.ensureSchema();
      await h.backend.ensureFormatting();
      await h.backend.insertRow(NEW_ROW);
      await h.backend.load();
    };

    it("load, ensureSchema, ensureFormatting and insertRow leave a tracker without it as it is", async () => {
      const h = await setup();
      await ops(h);
      expect((await h.read()).details).toBeUndefined();
    });

    it("and leave an existing tab as it is", async () => {
      const h = await setup(withDetails());
      const before = (await h.read()).details;
      await ops(h);
      expect((await h.read()).details).toEqual(before);
    });
  });

  describe("details: changes", () => {
    it.each(AWKWARD)("keeps %s as typed, set and added", async (value) => {
      const h = await setup(withDetails());
      await h.backend.changeDetails(set("Website", "value", value));
      await h.backend.changeDetails(add("Mine", value));
      const { details } = await h.backend.load();
      expect(details).toContainEqual({ name: "Website", value });
      expect(details).toContainEqual({ name: "Mine", value });
      expect(await stored(h)).toContainEqual(["", "Website", value]);
    });

    it("changes one cell and leaves extra columns and ignored rows", async () => {
      const h = await setup(withDetails());
      const expected = raw(detailTab());
      await h.backend.changeDetails(set("github", "value", "new"));
      expected[3] = ["", "GitHub", "new"];
      expect(await stored(h)).toEqual(expected);
      await h.backend.changeDetails(set("GitHub", "name", "Code"));
      expected[3] = ["", "Code", "new"];
      expect(await stored(h)).toEqual(expected);
      await h.backend.changeDetails(set("Code", "value", ""));
      expected[3] = ["", "Code"];
      expect(await stored(h)).toEqual(expected);
      await h.backend.changeDetails(add("Phone", "1"));
      expected.push(["", "Phone", "1"]);
      expect(await stored(h)).toEqual(expected);
    });

    it("removes a row and puts it back as it was, once", async () => {
      const h = await setup(withDetails());
      const removed = must(await h.backend.changeDetails(remove("Email")));
      expect(removed).toMatchObject({
        name: "Email",
        value: "alex@example.com",
        position: 0,
        row: 1,
      });
      const without = raw(detailTab());
      without.splice(1, 1);
      expect(await stored(h)).toEqual(without);
      // The second row of the name counts now.
      expect((await h.backend.load()).details?.[1]).toEqual({
        name: "email",
        value: "second",
      });
      const back = JSON.parse(JSON.stringify(removed)) as typeof removed;
      await h.backend.changeDetails({ kind: "restore", row: back });
      expect(await stored(h)).toEqual(raw(detailTab()));
      await h.backend.changeDetails({ kind: "restore", row: back });
      expect(await stored(h)).toEqual(raw(detailTab()));
    });

    it("goes to the row that has the name now", async () => {
      const h = await setup(
        withDetails([
          ["Name", "Value"],
          ["b", "2"],
          ["a", "1"],
        ]),
      );
      await h.backend.changeDetails(set("a", "value", "3"));
      expect(await stored(h)).toEqual([
        ["Name", "Value"],
        ["b", "2"],
        ["a", "3"],
      ]);
    });

    it.each<
      [string, DetailChange, "RowNotFound" | "Duplicate" | "SchemaInvalid"]
    >([
      ["a name that is gone", set("Phone", "value", "1"), "RowNotFound"],
      ["a removal of one", remove("Phone"), "RowNotFound"],
      ["a used name", set("Email", "name", "github"), "Duplicate"],
      ["a blank name", set("Email", "name", " "), "SchemaInvalid"],
      ["a second of a name", add("GITHUB"), "Duplicate"],
    ])("refuses %s and writes nothing", async (_case, change, code) => {
      const h = await setup(withDetails());
      await expectTrackerError(h.backend.changeDetails(change), code);
      expect(await stored(h)).toEqual(raw(detailTab()));
    });

    it.each([
      ["a missing", undefined],
      ["a blank", [["", ""], [""]]],
    ])(
      "creates %s tab with the predefined names and the change",
      async (_case, table) => {
        const h = await setup(table ? withDetails(table) : baseTables());
        await h.backend.changeDetails(set("Phone", "value", "007"));
        const expected = detailsTable();
        expected[3] = ["Phone", "007"];
        expect(await stored(h)).toEqual(raw(expected));
        expect((await h.backend.load()).details).toHaveLength(
          SEED_DETAIL_NAMES.length,
        );
      },
    );

    it("removes a predefined name from a missing tab and puts it back", async () => {
      const h = await setup();
      const removed = must(await h.backend.changeDetails(remove("Email")));
      expect((await h.backend.load()).details).toHaveLength(5);
      await h.backend.changeDetails({ kind: "restore", row: removed });
      expect(await stored(h)).toEqual(raw(detailsTable()));
    });

    it("leaves a header-only tab empty apart from the change", async () => {
      const h = await setup(withDetails([["Name", "Value"]]));
      await h.backend.changeDetails(add("a", "1"));
      expect(await stored(h)).toEqual([
        ["Name", "Value"],
        ["a", "1"],
      ]);
      await h.backend.changeDetails(remove("a"));
      expect(await stored(h)).toEqual([["Name", "Value"]]);
      expect((await h.backend.load()).details).toEqual([]);
    });
  });
}
