import { describe, expect, it } from "vitest";
import type { TrackerErrorCode } from "@/errors";
import { detailsTable, type DetailOp } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { memoryRemovedLog } from "../../helpers/removed-log";
import {
  baseTables,
  normTable,
  normTables,
  type ContractCtx,
  type ContractHarness,
} from "./harness";

/** An extra column, a row without a name and a repeated name: none of them is ours to touch. */
const own = (): Cell[][] => [
  ["Name", "Value", "Note"],
  ["Email", "a@example.com", "home"],
  ["", "lost", "keep"],
  ["Phone", "+48 1", "mobile"],
  ["GitHub", "", ""],
  ["phone", "second", "twin"],
];

/** my-details HLD §3, §4: the same rules in every backend. */
export function detailsGroups(ctx: ContractCtx): void {
  const { setup, expectRefused } = ctx;
  const withDetails = (details?: Cell[][]): Promise<ContractHarness> =>
    setup({ ...baseTables(), ...(details ? { details } : {}) });
  const rows = async (h: ContractHarness): Promise<string[][]> =>
    normTable((await h.read()).details);

  describe("details: load", () => {
    it("reads the rows that count, in sheet order", async () => {
      const h = await withDetails(own());
      expect((await h.backend.load()).details).toEqual([
        { name: "Email", value: "a@example.com" },
        { name: "Phone", value: "+48 1" },
        { name: "GitHub", value: "" },
      ]);
    });

    it.each<[string, Cell[][] | undefined, unknown]>([
      ["a missing tab", undefined, null],
      ["a blank tab", [["", " "]], null],
      ["a header alone", [["Name", "Value"]], []],
    ])("reads %s and writes nothing to it", async (_, details, expected) => {
      const h = await withDetails(details);
      const before = await rows(h);
      expect((await h.backend.load()).details).toEqual(expected);
      await h.backend.ensureSchema();
      await h.backend.ensureFormatting();
      expect((await h.backend.load()).details).toEqual(expected);
      expect(await rows(h)).toEqual(before);
    });
  });

  describe("details: change", () => {
    const changes: [string, DetailOp, (t: string[][]) => void][] = [
      [
        "a value",
        { type: "setDetail", name: "phone", value: "+48 2" },
        (t) => (t[3] = ["Phone", "+48 2", "mobile"]),
      ],
      [
        "an emptied value",
        { type: "setDetail", name: "Email", value: "" },
        (t) => (t[1] = ["Email", "", "home"]),
      ],
      [
        "a name",
        { type: "renameDetail", name: "GitHub", to: "Code", value: "" },
        (t) => (t[4] = ["Code"]),
      ],
      [
        "a new detail",
        { type: "addDetail", name: "City", value: "Oslo" },
        (t) => t.push(["City", "Oslo"]),
      ],
      [
        "a new detail without a value",
        { type: "addDetail", name: "City", value: "" },
        (t) => t.push(["City"]),
      ],
      [
        "a removal",
        { type: "removeDetail", name: "GitHub", id: "r1" },
        (t) => t.splice(4, 1),
      ],
    ];
    it.each(changes)(
      "writes %s and nothing else, also when repeated",
      async (_, op, edit) => {
        const h = await withDetails(own());
        const before = normTables(await h.read());
        const log = memoryRemovedLog();
        await h.backend.changeDetail(op, log);
        const expected = structuredClone(before.details);
        edit(expected);
        expect(normTables(await h.read())).toEqual({
          ...before,
          details: normTable(expected),
        });
        await h.backend.changeDetail(op, log);
        expect(await rows(h)).toEqual(normTable(expected));
      },
    );

    it("follows a row that moved and columns that were swapped", async () => {
      const h = await withDetails([
        ["Value", "Name"],
        ["", "City"],
        ["old", "Phone"],
      ]);
      await h.backend.changeDetail({
        type: "setDetail",
        name: "Phone",
        value: "new",
      });
      expect((await rows(h))[2]).toEqual(["new", "Phone"]);
    });

    it.each<[string, DetailOp, TrackerErrorCode]>([
      [
        "a value of a detail that is gone",
        { type: "setDetail", name: "City", value: "x" },
        "RowNotFound",
      ],
      [
        "a name in use",
        { type: "renameDetail", name: "Email", to: "PHONE", value: "" },
        "Duplicate",
      ],
      [
        "adding a name in use",
        { type: "addDetail", name: "github", value: "x" },
        "Duplicate",
      ],
      [
        "removing a detail that is gone",
        { type: "removeDetail", name: "City", id: "r1" },
        "RowNotFound",
      ],
    ])("refuses %s and writes nothing", async (_, op, code) => {
      const h = await withDetails(own());
      await expectRefused(h, () => h.backend.changeDetail(op), code);
    });
  });

  describe("details: remove and Undo", () => {
    it.each(["Email", "Phone", "GitHub"])(
      "puts %s back in its place with its other cells",
      async (name) => {
        const h = await withDetails(own());
        const before = await rows(h);
        const log = memoryRemovedLog();
        await h.backend.changeDetail(
          { type: "removeDetail", name, id: "r1" },
          log,
        );
        expect(await rows(h)).toHaveLength(before.length - 1);
        const row = await log.get("r1");
        if (!row) throw new Error("the row was not kept");
        // What the queue stores is JSON.
        const op = JSON.parse(
          JSON.stringify({ type: "restoreDetail", row }),
        ) as DetailOp;
        await h.backend.changeDetail(op);
        expect(await rows(h)).toEqual(before);
        await h.backend.changeDetail(op);
        expect(await rows(h)).toEqual(before);
      },
    );
  });

  describe("details: the first change", () => {
    it.each<[string, Cell[][] | undefined]>([
      ["missing", undefined],
      ["blank", [[""], ["", " "]]],
    ])(
      "creates a %s tab with the predefined names and the change",
      async (_, details) => {
        const h = await withDetails(details);
        await h.backend.changeDetail({
          type: "addDetail",
          name: "City",
          value: "Oslo",
        });
        expect(await rows(h)).toEqual(
          normTable([...detailsTable(), ["City", "Oslo"]]),
        );
        expect((await h.backend.load()).details).toHaveLength(7);
      },
    );

    it("creates the tab without a removed name, and Undo brings it back", async () => {
      const h = await withDetails();
      const log = memoryRemovedLog();
      await h.backend.changeDetail(
        { type: "removeDetail", name: "Phone", id: "r1" },
        log,
      );
      expect(await rows(h)).toHaveLength(6);
      const row = await log.get("r1");
      if (!row) throw new Error("the row was not kept");
      await h.backend.changeDetail({ type: "restoreDetail", row });
      expect(await rows(h)).toEqual(normTable(detailsTable()));
    });
  });
}
