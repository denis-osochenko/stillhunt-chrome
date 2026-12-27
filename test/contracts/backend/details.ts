import { describe, expect, it } from "vitest";
import {
  DETAIL_NAMES,
  detailsTable,
  type DetailChange,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import type { KeptDetail } from "@/backends/types";
import { removeDetail, undoRemoval } from "@@/test/helpers/details";
import {
  baseTables,
  normTable,
  type ContractCtx,
  type ContractHarness,
} from "./harness";

/** Hand-edited: own column, a row without a name, a repeated name. */
const EDITED: Cell[][] = [
  ["Name", "Value", "Notes"],
  ["Email", "a@b.c", "work"],
  ["", "orphan", "keep"],
  ["GitHub", "gh", "mine"],
  ["github", "second", "old"],
  ["Phone", "", ""],
];
const SEEDED = DETAIL_NAMES.map((name) => ({ name, value: "" }));

export function detailsGroups({ setup, expectRefused }: ContractCtx): void {
  const withTab = (details?: Cell[][]) =>
    setup({ ...baseTables(), ...(details ? { details } : {}) });
  const tab = async (h: ContractHarness) => normTable((await h.read()).details);
  const remove = (h: ContractHarness, name: string) =>
    removeDetail(h.backend, name);

  describe("my details: reading", () => {
    it("a hand-edited tab: row order, first of a repeated name, no unnamed rows", async () => {
      const h = await withTab(EDITED);
      expect((await h.backend.load()).details).toEqual([
        { name: "Email", value: "a@b.c" },
        { name: "GitHub", value: "gh" },
        { name: "Phone", value: "" },
      ]);
    });

    it.each([
      ["missing", undefined],
      ["blank", [["", ""]]],
    ])(
      "a %s tab reads as the predefined names and is not written",
      async (_, t) => {
        const h = await withTab(t);
        expect((await h.backend.load()).details).toEqual(SEEDED);
        await h.backend.ensureSchema();
        await h.backend.load();
        expect(await tab(h)).toEqual([]);
      },
    );

    it("a tab with only its header has no details", async () => {
      const h = await withTab([["Name", "Value"]]);
      expect((await h.backend.load()).details).toEqual([]);
    });
  });

  describe("my details: changes", () => {
    it.each<[DetailChange, number, string[]]>([
      [
        { kind: "rename", name: "email", to: "Mail" },
        1,
        ["Mail", "a@b.c", "work"],
      ],
      [
        { kind: "setValue", name: "Email", value: "" },
        1,
        ["Email", "", "work"],
      ],
      [{ kind: "setValue", name: "Phone", value: "+48" }, 5, ["Phone", "+48"]],
      [{ kind: "add", name: "Site", value: "s" }, 6, ["Site", "s"]],
      [{ kind: "add", name: "Site", value: "" }, 6, ["Site"]],
    ])("%j touches its own row only", async (change, row, cells) => {
      const h = await withTab(EDITED);
      let kept: KeptDetail = {};
      const keep = async (k: KeptDetail) => void (kept = k);
      await h.backend.changeDetails(change, { keep });
      const want = normTable(EDITED);
      want[row] = cells;
      expect(await tab(h)).toEqual(want);
      // Run again, as after a lost answer.
      await h.backend.changeDetails(change, { kept, keep });
      expect(await tab(h)).toEqual(want);
    });

    it("a rename changes the first row with the name, not the repeated one", async () => {
      const h = await withTab(EDITED);
      await h.backend.changeDetails({
        kind: "rename",
        name: "GITHUB",
        to: "Git",
      });
      const want = normTable(EDITED);
      want[3] = ["Git", "gh", "mine"];
      expect(await tab(h)).toEqual(want);
    });

    it.each(["Email", "GitHub", "Phone"])(
      "removing %s takes out its row; undo gives back the same tab",
      async (name) => {
        const h = await withTab(EDITED);
        const removed = await remove(h, name);
        expect(await tab(h)).toHaveLength(5);
        for (let i = 0; i < 2; i++) {
          await undoRemoval(h.backend, removed);
          expect(await tab(h)).toEqual(normTable(EDITED));
        }
      },
    );

    it("a removal run again after a lost answer leaves the lower row of that name", async () => {
      const h = await withTab(EDITED);
      const removed = await remove(h, "GitHub");
      const left = await tab(h);
      expect(await removeDetail(h.backend, "GitHub", removed)).toEqual(removed);
      expect(await tab(h)).toEqual(left);
      await undoRemoval(h.backend, removed);
      expect(await tab(h)).toEqual(normTable(EDITED));
    });

    it("a rename run again after a lost answer leaves the lower row of the old name", async () => {
      const h = await withTab(EDITED);
      const change = { kind: "rename", name: "GitHub", to: "Code" } as const;
      let kept: KeptDetail = {};
      const keep = async (k: KeptDetail) => void (kept = k);
      await h.backend.changeDetails(change, { keep });
      expect(kept.renamed).toEqual({ others: 1, rest: ["gh", "mine"] });
      const once = await tab(h);
      await h.backend.changeDetails(change, { kept, keep });
      expect(await tab(h)).toEqual(once);
    });

    it("the row is kept before it is deleted; when that fails it stays", async () => {
      const h = await withTab(EDITED);
      const keep = () => Promise.reject(new Error("disk full"));
      await expect(
        h.backend.changeDetails({ kind: "remove", name: "Email" }, { keep }),
      ).rejects.toThrow("disk full");
      expect(await tab(h)).toEqual(normTable(EDITED));
    });

    it("every detail can be removed and the last one put back", async () => {
      const h = await withTab([
        ["Name", "Value"],
        ["A", "1"],
      ]);
      const removed = await remove(h, "A");
      expect((await h.backend.load()).details).toEqual([]);
      await undoRemoval(h.backend, removed);
      expect((await h.backend.load()).details).toEqual([
        { name: "A", value: "1" },
      ]);
    });

    it.each([
      "+48 555 010 199",
      "0048123",
      "=1+1",
      "42",
      "1e5",
      "2026-01-05",
      "TRUE",
      "'quoted",
    ])("%s comes back unchanged", async (value) => {
      const h = await withTab(EDITED);
      await h.backend.changeDetails({ kind: "setValue", name: "Phone", value });
      await h.backend.changeDetails({ kind: "add", name: value, value });
      const { details } = await h.backend.load();
      expect(details[2]).toEqual({ name: "Phone", value });
      expect(details[3]).toEqual({ name: value, value });
    });

    it.each<[string, DetailChange]>([
      ["RowNotFound", { kind: "setValue", name: "Gone", value: "x" }],
      ["RowNotFound", { kind: "rename", name: "Gone", to: "New" }],
      ["RowNotFound", { kind: "rename", name: "Gone", to: "Email" }],
      ["RowNotFound", { kind: "remove", name: "Gone" }],
      ["Duplicate", { kind: "rename", name: "Phone", to: " EMAIL" }],
      ["Duplicate", { kind: "add", name: "email", value: "z" }],
      ["SchemaInvalid", { kind: "add", name: " ", value: "z" }],
      ["SchemaInvalid", { kind: "rename", name: "Phone", to: "n".repeat(41) }],
    ])("%s: %j writes nothing", async (code, change) => {
      const h = await withTab(EDITED);
      await expectRefused(
        h,
        () => h.backend.changeDetails(change),
        code as never,
      );
    });
  });

  describe("my details: the first change creates the tab", () => {
    it.each([
      ["missing", undefined],
      ["blank", [["", ""]]],
    ])("on a %s tab, with the predefined names", async (_, t) => {
      const h = await withTab(t);
      await h.backend.changeDetails({
        kind: "setValue",
        name: "Phone",
        value: "+48",
      });
      const want = normTable(detailsTable());
      want[3] = ["Phone", "+48"];
      expect(await tab(h)).toEqual(want);
    });

    it("also when the change is a removal, which can be undone", async () => {
      const h = await withTab();
      const removed = await remove(h, "Email");
      expect(await tab(h)).toHaveLength(6);
      await undoRemoval(h.backend, removed);
      expect(await tab(h)).toEqual(normTable(detailsTable()));
    });

    it("a refused change does not create it", async () => {
      const h = await withTab();
      await expectRefused(
        h,
        () =>
          h.backend.changeDetails({ kind: "add", name: "email", value: "x" }),
        "Duplicate",
      );
      expect(await tab(h)).toEqual([]);
    });
  });
}
