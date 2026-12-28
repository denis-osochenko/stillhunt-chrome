import { describe, expect, it } from "vitest";
import { changeDetails } from "@/backends/ops/detail-ops";
import {
  parseDetails,
  SEED_DETAIL_NAMES,
  seedDetailsTable,
  type DetailChange,
  type DetailResult,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { must } from "../../helpers/must";
import {
  baseTables,
  type ContractCtx,
  type ContractHarness,
  expectTrackerError,
  normTable,
  ref,
} from "./harness";

/** Six details, one of them as the short row Google returns, with a user column and two ignored rows. */
const TAB: Cell[][] = [
  ["Name", "Value", "Mine"],
  ["Full name", "Ann Lee", "keep 1"],
  ["", "nameless", "keep 2"],
  ["GitHub"],
  [],
  ["Phone", "+48 555 010 199", "", "keep 3"],
  ["github", "ignored repeat", "keep 4"],
  ["Website", "https://ann.example"],
];

const CHANGES: DetailChange[] = [
  { kind: "rename", name: "phone", to: "Mobile" },
  { kind: "setValue", name: "GitHub", value: "https://github.com/ann" },
  { kind: "add", name: "Blog", value: "https://blog.example" },
  { kind: "remove", name: "Phone" },
  {
    kind: "restore",
    name: "Blog",
    value: " two\nlines ",
    row: 5,
    after: "GitHub",
    extra: [{ value: "" }, { value: "mine" }],
  },
];

const byKind = CHANGES.map((change) => [change.kind, change] as const);

const PREDEFINED = SEED_DETAIL_NAMES.map((name, i) => ({
  name,
  value: "",
  row: i + 2,
}));

/** An answer without the backend's own records of the user's cells. */
const plain = ({ removed }: DetailResult): DetailResult =>
  removed
    ? {
        removed: {
          ...removed,
          ...(removed.extra
            ? { extra: removed.extra.map(({ value }) => ({ value })) }
            : {}),
        },
      }
    : {};

export function detailsGroups(ctx: ContractCtx): void {
  const seeded = (details?: Cell[][]): Promise<ContractHarness> =>
    ctx.setup(baseTables(), details ? { details } : {});
  const storedIn = async (h: ContractHarness): Promise<string[][]> =>
    normTable(must(await h.readDetails(), "the My details tab"));

  describe("My details: load", () => {
    it("load returns the six predefined names for a missing tab and for a blank tab, and stores nothing", async () => {
      const missing = await seeded();
      expect((await missing.backend.load()).details).toEqual(PREDEFINED);
      expect(await missing.readDetails()).toBeUndefined();

      const blank = await seeded([["", " "], []]);
      expect((await blank.backend.load()).details).toEqual(PREDEFINED);
      expect(await storedIn(blank)).toEqual([]);
    });

    it("load returns [] for a header-only tab", async () => {
      const h = await seeded([["Name", "Value"]]);
      expect((await h.backend.load()).details).toEqual([]);
      expect(await storedIn(h)).toEqual([["Name", "Value"]]);
    });

    it("load returns the rows in tab order, skipping nameless and repeated rows", async () => {
      const h = await seeded(TAB);
      expect((await h.backend.load()).details).toEqual([
        { name: "Full name", value: "Ann Lee", row: 2 },
        { name: "GitHub", value: "", row: 4 },
        { name: "Phone", value: "+48 555 010 199", row: 6 },
        { name: "Website", value: "https://ann.example", row: 8 },
      ]);
      expect(await storedIn(h)).toEqual(normTable(TAB));
    });

    it("values come back from load unchanged", async () => {
      const h = await seeded([["Name", "Value"]]);
      const values = [
        "+48 555 010 199",
        "0123",
        "=1+1",
        "1e5",
        "2026-12-25",
        "TRUE",
      ];
      for (const [i, value] of values.entries())
        await h.backend.changeDetails({ kind: "add", name: `d${i}`, value });
      const { details } = await h.backend.load();
      expect(must(details).map((d) => d.value)).toEqual(values);
      // Text, not a number, formula, date or boolean.
      const cells = must(await h.readDetails()).slice(1);
      expect(cells.map((row) => row[1])).toEqual(values);
    });
  });

  describe("My details: changes", () => {
    it.each(byKind)(
      "%s stores exactly what the pure op returns",
      async (_kind, change) => {
        const h = await seeded(TAB);
        const expected = changeDetails(TAB, change);
        expect(plain(await h.backend.changeDetails(change))).toEqual(
          expected.result,
        );
        const after = await storedIn(h);
        expect(after).toEqual(normTable(expected.table));
        expect(after).not.toEqual(normTable(TAB));
        expect((await h.backend.load()).details).toEqual(
          parseDetails(expected.table),
        );
      },
    );

    it("remove answers with the row as stored, and restoring that answer stores the tab as it was", async () => {
      const long = `  first line\n${"x".repeat(600)}`;
      const tab: Cell[][] = [
        ["Name", "Value", "Mine"],
        ["GitHub", "one", "a", "", "b"],
        ["Cover note", long],
        ["github", "two"],
        ["Phone"],
      ];
      const h = await seeded(tab);

      const cover = await h.backend.changeDetails({
        kind: "remove",
        name: "cover note",
      });
      expect(cover).toEqual({
        removed: { name: "Cover note", value: long, row: 3, after: "GitHub" },
      });
      await h.backend.changeDetails({
        kind: "restore",
        ...must(cover.removed),
      });
      expect(await storedIn(h)).toEqual(normTable(tab));
      expect(must(await h.readDetails())[2]?.[1]).toBe(long); // not trimmed

      const repeated = await h.backend.changeDetails({
        kind: "remove",
        name: "GitHub",
      });
      expect(plain(repeated)).toEqual({
        removed: {
          name: "GitHub",
          value: "one",
          row: 2,
          after: null,
          extra: [{ value: "a" }, { value: "" }, { value: "b" }],
          others: 1,
        },
      });
      const restore: DetailChange = {
        kind: "restore",
        ...must(repeated.removed),
      };
      await h.backend.changeDetails(restore);
      expect(await storedIn(h)).toEqual(normTable(tab));
      await expectTrackerError(
        h.backend.changeDetails(restore),
        "DetailExists",
      );

      // The last row, stored without a value cell.
      const last = await h.backend.changeDetails({
        kind: "remove",
        name: "Phone",
      });
      expect(await storedIn(h)).toEqual(normTable(tab.slice(0, 4)));
      await h.backend.changeDetails({ kind: "restore", ...must(last.removed) });
      expect(await storedIn(h)).toEqual(normTable(tab));
    });

    it("Remove, then Undo keeps the type of the cells in the user's columns", async () => {
      const own: Cell[] = [5, "", true, 46381, "12"];
      const h = await seeded([
        ["Name", "Value", "Mine"],
        ["GitHub", "one", ...own],
      ]);
      const { removed } = await h.backend.changeDetails({
        kind: "remove",
        name: "GitHub",
      });
      await h.backend.changeDetails({ kind: "restore", ...must(removed) });
      const row = must(must(await h.readDetails())[1]);
      expect(row.slice(2).map((c) => c ?? "")).toEqual(own);
    });

    it("a refused change leaves the stored tab unchanged", async () => {
      const h = await seeded(TAB);
      const refused: Array<
        [DetailChange, "DetailNotFound" | "DetailExists" | "SchemaInvalid"]
      > = [
        [{ kind: "rename", name: "Blog", to: "Site" }, "DetailNotFound"],
        [{ kind: "setValue", name: "Blog", value: "x" }, "DetailNotFound"],
        [{ kind: "remove", name: "Blog" }, "DetailNotFound"],
        [{ kind: "rename", name: "Phone", to: "github" }, "DetailExists"],
        [{ kind: "add", name: "phone", value: "x" }, "DetailExists"],
        [
          { kind: "restore", name: "Phone", value: "x", row: 6, after: null },
          "DetailExists",
        ],
        [{ kind: "add", name: " ", value: "x" }, "SchemaInvalid"],
      ];
      for (const [change, code] of refused) {
        await expectTrackerError(h.backend.changeDetails(change), code);
        expect(await storedIn(h)).toEqual(normTable(TAB));
      }
    });

    it("the first change on a tracker without the tab stores the header, the six names and the change", async () => {
      const h = await seeded();
      const before = await h.read();
      expect(
        await h.backend.changeDetails({
          kind: "setValue",
          name: "github",
          value: "https://github.com/ann",
        }),
      ).toEqual({});
      expect(await storedIn(h)).toEqual([
        ["Name", "Value"],
        ["Full name"],
        ["Email"],
        ["Phone"],
        ["LinkedIn"],
        ["GitHub", "https://github.com/ann"],
        ["Website"],
      ]);
      expect(await h.read()).toEqual(before);
    });

    it("a first change to an unknown name is DetailNotFound and adds no tab", async () => {
      const h = await seeded();
      await expectTrackerError(
        h.backend.changeDetails({ kind: "remove", name: "Blog" }),
        "DetailNotFound",
      );
      expect(await h.readDetails()).toBeUndefined();
    });

    it("ensureSchema and ensureFormatting add no My details tab", async () => {
      const h = await seeded();
      await h.backend.ensureSchema();
      await h.backend.ensureFormatting();
      expect(await h.readDetails()).toBeUndefined();
    });

    it("the other writes leave a stored My details tab as it is", async () => {
      const h = await seeded(TAB);
      await h.backend.ensureSchema();
      await h.backend.ensureFormatting();
      await h.backend.setStatusMode("history");
      await h.backend.setStatus(ref("Acme", "Engineer", 3), "Offer", [
        "Applied",
      ]);
      expect(await storedIn(h)).toEqual(normTable(TAB));
    });

    it("a third column and an ignored row are unchanged after every kind of change", async () => {
      const kept = (table: Cell[][]): string[][] =>
        // The user's cells: the header, ignored rows, and column C on of every other row.
        normTable(
          table
            .filter((row) => !["Phone", "Mobile"].includes(String(row[0])))
            .map((row) =>
              ["", "github", "Name"].includes(String(row[0] ?? ""))
                ? row
                : ["", "", ...row.slice(2)],
            ),
        ).filter((row) => row.length > 0);
      for (const change of CHANGES) {
        const h = await seeded(TAB);
        await h.backend.changeDetails(change);
        const after = must(await h.readDetails());
        const user = kept(after);
        if (change.kind === "restore")
          expect(user).toContainEqual(["", "", "", "mine"]);
        expect(user.filter((row) => row[3] !== "mine")).toEqual(kept(TAB));
        // The row of a rename keeps its own cells too.
        const phone = after.find((row) =>
          ["Phone", "Mobile"].includes(String(row[0])),
        );
        if (change.kind === "remove") expect(phone).toBeUndefined();
        else expect(must(phone)[3]).toBe("keep 3");
      }
    });

    it("a predefined name removed first leaves the other five", async () => {
      const h = await seeded();
      const { removed } = await h.backend.changeDetails({
        kind: "remove",
        name: "Email",
      });
      expect(removed).toEqual({
        name: "Email",
        value: "",
        row: 3,
        after: "Full name",
      });
      expect(await storedIn(h)).toEqual(
        normTable(seedDetailsTable().filter((row) => row[0] !== "Email")),
      );
    });
  });
}
