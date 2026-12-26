import { describe, expect, it } from "vitest";
import { PREDEFINED_DETAILS } from "@/tracker/details";
import type { ChangeLog } from "@/backends/types";
import type { Cell } from "@/tracker/parse";
import { baseTables, normTable, type ContractCtx } from "./harness";

const EMPTY = PREDEFINED_DETAILS.map((name) => ({ name, value: "" }));

const withDetails = (details: Cell[][]) => ({ ...baseTables(), details });

export function detailsGroups(ctx: ContractCtx): void {
  const { setup, expectRefused } = ctx;

  describe("details", () => {
    it("a tracker without the tab loads the predefined names and is left alone", async () => {
      const h = await setup();
      expect((await h.backend.load()).details).toEqual(EMPTY);
      await h.backend.ensureSchema();
      expect(normTable((await h.read()).details)).toEqual([]);
    });

    it("loads the list in row order by the reading rules", async () => {
      const h = await setup(
        withDetails([
          ["Name", "Value", "Note"],
          ["Phone", "+48 555 010 199"],
          ["", "loose"],
          ["GitHub", "one"],
          ["github", "two"],
        ]),
      );
      expect((await h.backend.load()).details).toEqual([
        { name: "Phone", value: "+48 555 010 199" },
        { name: "GitHub", value: "one" },
      ]);
    });

    it("the first change creates the tab with the predefined names and that change", async () => {
      const h = await setup();
      await h.backend.changeDetails({
        kind: "setValue",
        name: "Phone",
        value: "+48",
      });
      expect(normTable((await h.read()).details)).toEqual([
        ["Name", "Value"],
        ["Full name"],
        ["Email"],
        ["Phone", "+48"],
        ["LinkedIn"],
        ["GitHub"],
        ["Website"],
      ]);
    });

    it("values come back unchanged as text", async () => {
      const h = await setup();
      const values = ["+48555", "0048", "=1+1", "12.50", "2026-01-02", "TRUE"];
      for (const [i, value] of values.entries())
        await h.backend.changeDetails({ kind: "add", name: `n${i}`, value });
      const { details } = await h.backend.load();
      expect(details.slice(EMPTY.length).map((d) => d.value)).toEqual(values);
    });

    it("every kind of change leaves the extra column and the ignored rows alone", async () => {
      const table: Cell[][] = [
        ["Name", "Value", "Note"],
        ["Phone", "1", "p"],
        ["", "loose", "l"],
        ["GitHub", "2", "g"],
        ["GITHUB", "3", "g2"],
        ["Email", "4", "e"],
      ];
      const h = await setup(withDetails(table));
      const { backend } = h;
      await backend.changeDetails({ kind: "rename", name: "Phone", to: "Tel" });
      await backend.changeDetails({
        kind: "setValue",
        name: "github",
        value: "22",
      });
      await backend.changeDetails({ kind: "add", name: "New", value: "5" });
      const removed = await backend.changeDetails({
        kind: "remove",
        name: "Email",
      });
      expect(normTable((await h.read()).details)).toEqual([
        ["Name", "Value", "Note"],
        ["Tel", "1", "p"],
        ["", "loose", "l"],
        ["GitHub", "22", "g"],
        ["GITHUB", "3", "g2"],
        ["New", "5"],
      ]);
      if (removed === null) throw new Error("a removal returns the row");
      await backend.changeDetails({ kind: "restore", removed });
      expect(normTable((await h.read()).details)[5]).toEqual([
        "Email",
        "4",
        "e",
      ]);
    });

    it("a removed last detail comes back below its blank rows", async () => {
      const table: Cell[][] = [["Name", "Value"], ["A", "1"], [], ["B", "2"]];
      const h = await setup(withDetails(table));
      const before = normTable((await h.read()).details);
      const removed = await h.backend.changeDetails({
        kind: "remove",
        name: "B",
      });
      if (removed === null) throw new Error("a removal returns the row");
      await h.backend.changeDetails({ kind: "restore", removed });
      expect(normTable((await h.read()).details)).toEqual(before);
    });

    it("tells what it is about to write, and a retry of a change that was made writes nothing", async () => {
      const h = await setup(
        withDetails([["Name", "Value"], ["A", "1", "x"], ["a", "2"], ["B"]]),
      );
      for (const change of [
        { kind: "add", name: "C", value: "1" },
        { kind: "remove", name: "A" },
        { kind: "rename", name: "B", to: "BB" },
      ] as const) {
        const log: ChangeLog = {
          sent: null,
          sending: async (sent) => void (log.sent = sent),
        };
        const removed = await h.backend.changeDetails(change, log);
        expect(log.sent).toEqual({ removed });
        const before = normTable((await h.read()).details);
        expect(await h.backend.changeDetails(change, log)).toEqual(removed);
        expect(normTable((await h.read()).details)).toEqual(before);
      }
    });

    it("refuses a used name and a detail that is gone, writing nothing", async () => {
      const h = await setup(withDetails([["Name", "Value"], ["A"], ["B"]]));
      const before = normTable((await h.read()).details);
      await expectRefused(
        h,
        () => h.backend.changeDetails({ kind: "rename", name: "A", to: " b " }),
        "Duplicate",
      );
      await expectRefused(
        h,
        () => h.backend.changeDetails({ kind: "remove", name: "C" }),
        "RowNotFound",
      );
      expect(normTable((await h.read()).details)).toEqual(before);
    });
  });
}
