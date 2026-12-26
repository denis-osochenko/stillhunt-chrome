import { describe, expect, it } from "vitest";
import type { Cell } from "@/tracker/parse";
import {
  baseTables,
  type ContractCtx,
  type ContractHarness,
  normTable,
} from "./harness";

const PREDEFINED = [
  ["Full name"],
  ["Email"],
  ["Phone"],
  ["LinkedIn"],
  ["GitHub"],
  ["Website"],
];

/** Edited by hand: an extra column, a row without a name, a repeat, a note below. */
const byHand = (): Cell[][] => [
  ["Name", "Value", "Note"],
  ["Email", "a@b.test", "work"],
  ["", "no name", "keep"],
  ["GitHub", "gh", "n1"],
  ["Phone", "+48 555", ""],
  ["github", "repeat", "n2"],
];

export function detailsGroups(ctx: ContractCtx): void {
  const { setup, expectRefused } = ctx;
  const withDetails = (details?: Cell[][]): Promise<ContractHarness> =>
    setup({ ...baseTables(), ...(details ? { details } : {}) });
  const stored = async (h: ContractHarness) =>
    normTable((await h.read()).details);
  const loaded = async (h: ContractHarness) =>
    (await h.backend.load()).schema.details;

  describe("My details", () => {
    it("a load reads the tab by its rules and writes nothing to it", async () => {
      const h = await withDetails(byHand());
      expect(await loaded(h)).toEqual([
        { name: "Email", value: "a@b.test" },
        { name: "GitHub", value: "gh" },
        { name: "Phone", value: "+48 555" },
      ]);
      expect(await stored(h)).toEqual(normTable(byHand()));
    });

    it.each([
      ["missing", undefined],
      ["blank", [["", " "], [""]] as Cell[][]],
    ])(
      "a %s tab stays as it is until the first change, which creates it with the predefined names",
      async (_, details) => {
        const h = await withDetails(details);
        expect(await loaded(h)).toBeUndefined();
        await h.backend.ensureSchema();
        expect(await stored(h)).toEqual([]);
        await h.backend.editDetails({
          kind: "setValue",
          name: "GitHub",
          value: "gh",
        });
        expect(await stored(h)).toEqual([
          ["Name", "Value"],
          ...PREDEFINED.map(([n]) => (n === "GitHub" ? [n, "gh"] : [n])),
        ]);
      },
    );

    it("a removal on a tracker without the tab creates it without that name; Undo puts it back", async () => {
      const h = await withDetails();
      const removed = await h.backend.editDetails({
        kind: "remove",
        name: "Phone",
      });
      expect(await stored(h)).toEqual([
        ["Name", "Value"],
        ...PREDEFINED.filter(([n]) => n !== "Phone"),
      ]);
      if (removed === null) throw new Error("no removed row");
      await h.backend.editDetails({ kind: "restore", removed });
      expect(await stored(h)).toEqual([["Name", "Value"], ...PREDEFINED]);
    });

    it("a tab with only its header row stays empty until a detail is added", async () => {
      const h = await withDetails([["Name", "Value"]]);
      expect(await loaded(h)).toEqual([]);
      await h.backend.editDetails({ kind: "add", name: "Blog", value: "b" });
      expect(await stored(h)).toEqual([
        ["Name", "Value"],
        ["Blog", "b"],
      ]);
    });

    it.each(["+48 555", "0048", "=1+1", "123", "2026-01-05", "TRUE", "'x"])(
      "the value %s comes back unchanged, as text",
      async (value) => {
        const h = await withDetails([["Name", "Value"], ["Email"]]);
        await h.backend.editDetails({ kind: "add", name: "A", value });
        await h.backend.editDetails({ kind: "setValue", name: "Email", value });
        expect(await loaded(h)).toEqual([
          { name: "Email", value },
          { name: "A", value },
        ]);
        expect((await h.read()).details?.[2]?.[1]).toBe(value);
      },
    );

    it("every kind of change leaves the user's cells and the ignored rows alone", async () => {
      const h = await withDetails(byHand());
      const want = byHand();
      const same = async () => expect(await stored(h)).toEqual(normTable(want));

      await h.backend.editDetails({
        kind: "setValue",
        name: "GITHUB",
        value: "x",
      });
      want[3] = ["GitHub", "x", "n1"];
      await same();
      await h.backend.editDetails({
        kind: "rename",
        name: "Phone",
        to: "Mobile",
      });
      want[4] = ["Mobile", "+48 555", ""];
      await same();
      await h.backend.editDetails({ kind: "add", name: "Blog", value: "b" });
      want.push(["Blog", "b"]);
      await same();
      const removed = await h.backend.editDetails({
        kind: "remove",
        name: "GitHub",
      });
      expect(await stored(h)).toEqual(
        normTable(want.filter((_, i) => i !== 3)),
      );
      if (removed === null) throw new Error("no removed row");
      await h.backend.editDetails({ kind: "restore", removed });
      await same();
    });

    it("a removed predefined name does not come back", async () => {
      const h = await withDetails([["Name", "Value"], ["Email"]]);
      await h.backend.editDetails({ kind: "remove", name: "Email" });
      expect(await loaded(h)).toEqual([]);
      expect(await stored(h)).toEqual([["Name", "Value"]]);
    });

    it("refuses a gone row, a used name, a missing name and texts over the limits", async () => {
      const h = await withDetails(byHand());
      const refuse = (
        change: Parameters<typeof h.backend.editDetails>[0],
        code: "RowNotFound" | "Duplicate" | "SchemaInvalid",
      ) => expectRefused(h, () => h.backend.editDetails(change), code);
      for (const change of [
        { kind: "setValue", name: "Blog", value: "x" },
        { kind: "rename", name: "Blog", to: "x" },
        { kind: "remove", name: "Blog" },
      ] as const)
        expect((await refuse(change, "RowNotFound")).message).toBe(
          "“Blog” is no longer in your sheet.",
        );
      await refuse({ kind: "add", name: "GITHUB ", value: "" }, "Duplicate");
      await refuse(
        { kind: "rename", name: "Email", to: "github" },
        "Duplicate",
      );
      await refuse({ kind: "add", name: " ", value: "x" }, "SchemaInvalid");
      await refuse(
        { kind: "rename", name: "Email", to: "x".repeat(41) },
        "SchemaInvalid",
      );
      await refuse(
        { kind: "setValue", name: "Email", value: "x".repeat(501) },
        "SchemaInvalid",
      );
    });
  });
}
