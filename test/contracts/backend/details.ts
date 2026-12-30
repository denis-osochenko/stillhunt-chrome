import { describe, expect, it } from "vitest";
import { PREDEFINED_DETAILS, type DetailChange } from "@/tracker/details";
import { removeDetail, undoOf } from "@@/test/helpers/removed-detail";
import type { Cell, TrackerTables } from "@/tracker/parse";
import type { TrackerErrorCode } from "@/errors";
import {
  baseTables,
  type ContractCtx,
  type ContractHarness,
  normTable,
  normTables,
  ref,
} from "./harness";

const PREDEFINED = PREDEFINED_DETAILS.map((name) => ({ name, value: "" }));
const H = ["Name", "Value"];
/** Edited by hand: a moved Value column, own columns, a row without a name and a repeated name. */
const HAND: Cell[][] = [
  ["Name", "Used for", "Value", "Note"],
  ["Email", "forms", "a@b.example", "n1"],
  ["", "a divider", "", ""],
  ["GitHub", "tech", "gh", "n2"],
  ["github", "old", "gh-old", "n3"],
  ["Phone", "", "+48", ""],
  ["", "", "", "last"],
];
const tables = (details?: Cell[][]): TrackerTables => ({
  ...baseTables(),
  ...(details ? { details } : {}),
});
const stored = async (h: ContractHarness) => normTables(await h.read()).details;

/** `noRows`: the backend cannot delete or insert a row, so the tests that need it are left out. */
export function detailsGroups(
  ctx: ContractCtx,
  { noRows = false }: { noRows?: boolean } = {},
): void {
  const { setup, expectRefused } = ctx;
  const itRows = it.skipIf(noRows);

  describe("My details: load", () => {
    it.each<[string, Cell[][] | undefined]>([
      ["missing", undefined],
      ["blank", [["", ""], [""]]],
    ])("a %s tab gives the predefined names", async (_, details) => {
      const h = await setup(tables(details));
      expect((await h.backend.load()).details).toEqual(PREDEFINED);
    });

    it("a tab with only its header row gives none", async () => {
      const h = await setup(tables([H]));
      expect((await h.backend.load()).details).toEqual([]);
    });

    it("a tab edited by hand is read by the reading rules", async () => {
      const h = await setup(tables(HAND));
      expect((await h.backend.load()).details).toEqual([
        { name: "Email", value: "a@b.example" },
        { name: "GitHub", value: "gh" },
        { name: "Phone", value: "+48" },
      ]);
    });
  });

  describe("My details: only changeDetail writes the tab", () => {
    it.each<[string, Cell[][] | undefined, string[][] | null]>([
      ["missing", undefined, null],
      ["blank", [["", ""]], []],
    ])("a %s tab stays so", async (_, details, expected) => {
      const h = await setup(tables(details));
      await h.backend.load();
      await h.backend.ensureSchema();
      await h.backend.ensureFormatting();
      await h.backend.setSetting("freshHours", "24");
      await h.backend.insertRow({ company: "New", title: "Job" });
      await h.backend.setStatus(ref("Acme", "Engineer", 3), "Offer", [
        "Applied",
      ]);
      await h.backend.load();
      expect(await stored(h)).toEqual(expected);
    });
  });

  describe("My details: the first change creates the tab", () => {
    describe.each<[string, Cell[][] | undefined]>([
      ["missing", undefined],
      ["blank", [["", ""], [""]]],
    ])("%s", (_, blank) => {
      it("with the predefined names and a new value", async () => {
        const h = await setup(tables(blank));
        const res = await h.backend.changeDetail({
          kind: "set",
          name: "Phone",
          field: "value",
          text: "+48 555 010 199",
        });
        const list = PREDEFINED.map((d) =>
          d.name === "Phone" ? { ...d, value: "+48 555 010 199" } : d,
        );
        expect(res).toEqual({ details: list });
        expect(await stored(h)).toEqual([
          H,
          ...list.map((d) => (d.value ? [d.name, d.value] : [d.name])),
        ]);
        expect((await h.backend.load()).details).toEqual(list);
      });

      it("with the predefined names and a new detail", async () => {
        const h = await setup(tables(blank));
        await h.backend.changeDetail({ kind: "add", name: "Blog", value: "b" });
        expect(await stored(h)).toEqual([
          H,
          ...PREDEFINED.map((d) => [d.name]),
          ["Blog", "b"],
        ]);
      });

      itRows("without the removed one, which Undo puts back", async () => {
        const h = await setup(tables(blank));
        const res = await removeDetail(h.backend, "Email");
        expect(res.details).toEqual(
          PREDEFINED.filter((d) => d.name !== "Email"),
        );
        expect(await stored(h)).toHaveLength(6);
        expect((await h.backend.changeDetail(undoOf(res))).details).toEqual(
          PREDEFINED,
        );
        expect((await h.backend.load()).details).toEqual(PREDEFINED);
      });
    });
  });

  describe("My details: changes on a tab edited by hand", () => {
    /** HAND after `edit`, as stored. */
    const after = (edit: (t: Cell[][]) => void): string[][] => {
      const t = structuredClone(HAND);
      edit(t);
      return normTable(t);
    };

    it("a value changes in its one cell", async () => {
      const h = await setup(tables(HAND));
      const res = await h.backend.changeDetail({
        kind: "set",
        name: " GITHUB ",
        field: "value",
        text: " new ",
      });
      expect(res.details[1]).toEqual({ name: "GitHub", value: "new" });
      expect(await stored(h)).toEqual(
        after((t) => {
          (t[3] as Cell[])[2] = "new";
        }),
      );
    });

    it("a name changes in its one cell, and the repeated one is listed then", async () => {
      const h = await setup(tables(HAND));
      const res = await h.backend.changeDetail({
        kind: "set",
        name: "GitHub",
        field: "name",
        text: "GitLab",
      });
      expect(res.details.map((d) => d.name)).toEqual([
        "Email",
        "GitLab",
        "github",
        "Phone",
      ]);
      expect(await stored(h)).toEqual(
        after((t) => {
          (t[3] as Cell[])[0] = "GitLab";
        }),
      );
      expect((await h.backend.load()).details).toEqual(res.details);
    });

    it("a new detail goes below the last row, ignored rows included", async () => {
      const h = await setup(tables(HAND));
      const res = await h.backend.changeDetail({
        kind: "add",
        name: "Blog",
        value: "b",
      });
      expect(res.details.at(-1)).toEqual({ name: "Blog", value: "b" });
      expect(await stored(h)).toEqual(
        after((t) => t.push(["Blog", "", "b", ""])),
      );
    });

    itRows(
      "Remove and Undo leave the tab as it was, own columns included",
      async () => {
        const h = await setup(tables(HAND));
        for (const name of ["GitHub", "Email", "Phone"]) {
          const row = HAND.findIndex((r) => r[0] === name);
          const res = await removeDetail(h.backend, name);
          expect(await stored(h)).toEqual(after((t) => t.splice(row, 1)));
          await h.backend.changeDetail(undoOf(res));
          expect(await stored(h)).toEqual(normTable(HAND));
        }
      },
    );

    itRows("Undo follows the detail above to where it is now", async () => {
      const h = await setup(tables([H, ["A", "1"], ["B", "2"], ["C", "3"]]));
      const res = await removeDetail(h.backend, "B");
      const first = await removeDetail(h.backend, "A");
      await h.backend.changeDetail({ kind: "add", name: "D", value: "" });
      await h.backend.changeDetail(undoOf(first));
      const { details } = await h.backend.changeDetail(undoOf(res));
      expect(details.map((d) => d.name)).toEqual(["A", "B", "C", "D"]);
    });

    itRows(
      "a restore without the row's data puts back the name and the value",
      async () => {
        const h = await setup(tables(HAND));
        const res = await removeDetail(h.backend, "GitHub");
        const { data, ...rest } = res.removed;
        expect(data).toBeTypeOf("string");
        await h.backend.changeDetail({ kind: "restore", ...rest });
        expect(await stored(h)).toEqual(
          after((t) => {
            t[3] = ["GitHub", "", "gh", ""];
          }),
        );
      },
    );

    itRows(
      "removing every detail leaves the header, and the tab stays empty",
      async () => {
        const h = await setup(tables([H, ["A", "1"], ["B", ""]]));
        await h.backend.changeDetail({ kind: "remove", name: "A" });
        const res = await h.backend.changeDetail({ kind: "remove", name: "B" });
        expect(res.details).toEqual([]);
        expect(await stored(h)).toEqual([H]);
        expect((await h.backend.load()).details).toEqual([]);
        const added = await h.backend.changeDetail({
          kind: "add",
          name: "C",
          value: "",
        });
        expect(added.details).toEqual([{ name: "C", value: "" }]);
      },
    );

    itRows("leaves the tracker's other tabs alone", async () => {
      const h = await setup(tables(HAND));
      const before = { ...normTables(await h.read()), details: null };
      const res = await removeDetail(h.backend, "Email");
      await h.backend.changeDetail(undoOf(res));
      await h.backend.changeDetail({ kind: "add", name: "Blog", value: "" });
      expect({ ...normTables(await h.read()), details: null }).toEqual(before);
    });
  });

  describe("My details: values are text", () => {
    it.each([
      "+48 555 010 199",
      "007",
      "=1+1",
      "12.5",
      "2026-12-25",
      "TRUE",
      "'quoted",
      "1e5",
    ])("%s comes back unchanged", async (text) => {
      const h = await setup(tables());
      await h.backend.changeDetail({
        kind: "set",
        name: "Website",
        field: "value",
        text,
      });
      const { details } = await h.backend.changeDetail({
        kind: "add",
        name: "Own",
        value: text,
      });
      expect(details.at(-1)?.value).toBe(text);
      const loaded = (await h.backend.load()).details;
      expect(loaded.slice(-2)).toEqual([
        { name: "Website", value: text },
        { name: "Own", value: text },
      ]);
      expect((await h.read()).details?.at(-1)?.[1]).toBe(text);
    });
  });

  describe("My details: refusals write nothing", () => {
    it.each<[string, DetailChange, TrackerErrorCode]>([
      [
        "an empty name",
        { kind: "set", name: "Email", field: "name", text: " " },
        "SchemaInvalid",
      ],
      [
        "a name that is too long",
        { kind: "add", name: "n".repeat(41), value: "" },
        "SchemaInvalid",
      ],
      [
        "a value that is too long",
        { kind: "add", name: "New", value: "v".repeat(501) },
        "SchemaInvalid",
      ],
      [
        "a taken name",
        { kind: "set", name: "Email", field: "name", text: "  gitHUB " },
        "Duplicate",
      ],
      [
        "a new detail with a taken name",
        { kind: "add", name: "phone", value: "" },
        "Duplicate",
      ],
      [
        "a value of a detail that is gone",
        { kind: "set", name: "Gone", field: "value", text: "x" },
        "RowNotFound",
      ],
      [
        "a removal of a detail that is gone",
        { kind: "remove", name: "Gone" },
        "RowNotFound",
      ],
    ])("%s", async (_, change, code) => {
      for (const details of [HAND, undefined]) {
        const h = await setup(tables(details));
        await expectRefused(h, () => h.backend.changeDetail(change), code);
      }
    });
  });
}
