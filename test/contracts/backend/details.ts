/** Contract cases for My details: the reading rules and every change, on both backends. */
import { describe, expect, it } from "vitest";
import { PREDEFINED_DETAILS } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import {
  baseTables,
  expectTrackerError,
  normTable,
  type ContractCtx,
  type ContractHarness,
} from "./harness";

const HEADER = ["Name", "Value"];
const predefined = PREDEFINED_DETAILS.map((name) => ({ name, value: "" }));
const predefinedRows = PREDEFINED_DETAILS.map((name) => [name]);

/** A hand-edited tab: an extra column, a nameless row and a repeated name. */
const HAND_EDITED: Cell[][] = [
  [...HEADER, "Mine"],
  ["Phone", "+48 555 010 199", "work"],
  ["", "nameless", "keep"],
  ["GitHub", "https://github.com/a", "note"],
  ["  git  hub  ", "unrelated", ""],
  ["github", "ignored", "keep too"],
  ["Website", "", "w"],
];

export function detailsGroups({ setup }: ContractCtx): void {
  const seeded = (details?: Cell[][]) =>
    setup({ ...baseTables(), ...(details ? { details } : {}) });
  const rows = async (h: ContractHarness) =>
    normTable((await h.read()).details);
  const details = async (h: ContractHarness) =>
    (await h.backend.load()).details;

  describe("my details: reading", () => {
    it("reads rows in order, without nameless rows and later repeats", async () => {
      const h = await seeded(HAND_EDITED);
      expect(await details(h)).toEqual([
        { name: "Phone", value: "+48 555 010 199" },
        { name: "GitHub", value: "https://github.com/a" },
        { name: "git  hub", value: "unrelated" },
        { name: "Website", value: "" },
      ]);
    });

    it.each([
      ["a missing tab", undefined],
      ["a blank tab", [["", " "]]],
    ])("reads %s as null and never writes it", async (_what, table) => {
      const h = await seeded(table);
      const before = (await h.read()).details;
      await h.backend.ensureSchema();
      await h.backend.ensureFormatting();
      expect(await details(h)).toBeNull();
      expect(normTable((await h.read()).details)).toEqual(normTable(before));
    });

    it("reads a header-only tab as no details", async () => {
      const h = await seeded([HEADER]);
      expect(await details(h)).toEqual([]);
    });
  });

  describe("my details: changes", () => {
    it("changes one cell of the row that has the name, whatever its case", async () => {
      const h = await seeded(HAND_EDITED);
      await h.backend.changeDetail({
        kind: "value",
        name: "GITHUB",
        value: "  new  ",
      });
      await h.backend.changeDetail({
        kind: "rename",
        name: "Phone",
        to: " Mobile ",
      });
      const expected = normTable(HAND_EDITED);
      expected[1] = ["Mobile", "+48 555 010 199", "work"];
      expected[3] = ["GitHub", "new", "note"];
      expect(await rows(h)).toEqual(expected);
    });

    it.each(["+48 555 010 199", "0048", "=1+1", "123", "2024-01-31", "TRUE"])(
      "keeps %s as the text it is",
      async (value) => {
        const h = await seeded([HEADER, ["Phone", ""]]);
        await h.backend.changeDetail({ kind: "value", name: "Phone", value });
        expect(await details(h)).toEqual([{ name: "Phone", value }]);
        expect((await h.read()).details?.[1]?.[1]).toBe(value);
      },
    );

    it("adds after the last row, ignored ones included", async () => {
      const h = await seeded([...HAND_EDITED, ["", "", "tail"]]);
      await h.backend.changeDetail({
        kind: "add",
        detail: { name: "Portfolio", value: "p" },
      });
      expect((await rows(h)).slice(-2)).toEqual([
        ["", "", "tail"],
        ["Portfolio", "p"],
      ]);
    });

    it.each(["Phone", "GitHub", "Website"])(
      "removes %s and puts the whole row back in its place",
      async (name) => {
        const h = await seeded(HAND_EDITED);
        const shown = await details(h);
        const position = shown?.findIndex((d) => d.name === name) ?? -1;
        const removed = await h.backend.changeDetail({ kind: "remove", name });
        expect(await rows(h)).toEqual(
          normTable(HAND_EDITED).filter((r) => r[0] !== name),
        );
        await h.backend.changeDetail({
          kind: "restore",
          detail: shown?.[position] ?? { name, value: "" },
          position,
          ...removed,
          after: removed?.after ?? "",
        });
        expect(await rows(h)).toEqual(normTable(HAND_EDITED));
      },
    );

    const restorePhone = {
      kind: "restore",
      detail: { name: "Phone", value: "1" },
      after: "",
      position: 0,
    } as const;

    it("writes a restore once, however often it is sent", async () => {
      const h = await seeded([HEADER, ["Phone", "1"], ["GitHub", "g"]]);
      const removed = await h.backend.changeDetail({
        kind: "remove",
        name: "Phone",
      });
      const restore = { ...restorePhone, ...removed };
      await h.backend.changeDetail(restore);
      await h.backend.changeDetail(restore);
      expect(await rows(h)).toEqual([HEADER, ["Phone", "1"], ["GitHub", "g"]]);
    });

    it("refuses to restore a name given to another row meanwhile", async () => {
      const table = [HEADER, ["phone", "2"]];
      const h = await seeded(table);
      await expectTrackerError(
        h.backend.changeDetail(restorePhone),
        "Duplicate",
      );
      expect(await rows(h)).toEqual(table);
    });

    it("restores over a repeat that was there, but not over a new one", async () => {
      const h = await seeded([HEADER, ["Phone", "1"], ["phone", "old"]]);
      const removed = await h.backend.changeDetail({
        kind: "remove",
        name: "Phone",
      });
      expect(removed?.twins).toBe(1);
      await h.backend.changeDetail({
        kind: "add",
        detail: { name: "Fax", value: "" },
      });
      await h.backend.changeDetail({ ...restorePhone, ...removed });
      expect((await rows(h))[1]).toEqual(["Phone", "1"]);
    });

    it("refuses to restore beside a repeat that is new", async () => {
      const table = [HEADER, ["phone", "old"], ["PHONE", "new"]];
      const h = await seeded(table);
      await expectTrackerError(
        h.backend.changeDetail({ ...restorePhone, twins: 1 }),
        "Duplicate",
      );
      expect(await rows(h)).toEqual(table);
    });

    const before = [HEADER, ["Phone", "1"]];
    it.each([
      ["add", { kind: "add", detail: { name: "Fax", value: "2" } }],
      ["rename", { kind: "rename", name: "Phone", to: "Mobile" }],
      ["removal", { kind: "remove", name: "Phone", value: "1" }],
    ] as const)(
      "takes a repeated %s whose first reply was lost for done",
      async (_what, change) => {
        const h = await seeded(before);
        await h.backend.changeDetail(change);
        const after = await rows(h);
        await h.backend.changeDetail({ ...change, retried: true });
        expect(await rows(h)).toEqual(after);
      },
    );

    it.each([
      ["add", { kind: "add", detail: { name: "Fax", value: "2" } }],
      ["rename", { kind: "rename", name: "Phone", to: "Mobile" }],
      ["removal", { kind: "remove", name: "Phone", value: "1" }],
    ] as const)(
      "writes a repeated %s whose first try never arrived",
      async (_what, change) => {
        const [first, second] = [await seeded(before), await seeded(before)];
        await first.backend.changeDetail(change);
        await second.backend.changeDetail({ ...change, retried: true });
        expect(await rows(second)).toEqual(await rows(first));
      },
    );

    it("leaves a namesake alone when a removal is repeated", async () => {
      const h = await seeded([HEADER, ["phone", "old"]]);
      await h.backend.changeDetail({
        kind: "remove",
        name: "Phone",
        value: "1",
        retried: true,
      });
      expect(await rows(h)).toEqual([HEADER, ["phone", "old"]]);
    });

    it("refuses a repeated add when the name has another value", async () => {
      const h = await seeded(before);
      await expectTrackerError(
        h.backend.changeDetail({
          kind: "add",
          detail: { name: "Phone", value: "other" },
          retried: true,
        }),
        "Duplicate",
      );
    });

    it("restores below the same row when the rows moved meanwhile", async () => {
      const h = await seeded([HEADER, ["B", "2"], ["C", "3"]]);
      await h.backend.changeDetail({
        kind: "restore",
        detail: { name: "A", value: "1" },
        after: "C",
        index: 1,
        position: 1,
      });
      expect(await rows(h)).toEqual([
        HEADER,
        ["B", "2"],
        ["C", "3"],
        ["A", "1"],
      ]);
    });

    it("keeps a header-only tab's removed details removed", async () => {
      const h = await seeded([HEADER]);
      await h.backend.changeDetail({
        kind: "add",
        detail: { name: "Phone", value: "1" },
      });
      expect(await rows(h)).toEqual([HEADER, ["Phone", "1"]]);
    });

    it.each([
      ["a missing tab", undefined],
      ["a blank tab", [["", ""]]],
    ])(
      "on %s, the first change creates the predefined names with it",
      async (_what, table) => {
        const h = await seeded(table);
        await h.backend.changeDetail({
          kind: "value",
          name: "Phone",
          value: "0123",
        });
        expect(await rows(h)).toEqual([
          HEADER,
          ["Full name"],
          ["Email"],
          ["Phone", "0123"],
          ["LinkedIn"],
          ["GitHub"],
          ["Website"],
        ]);
      },
    );

    it("creates the tab for a rename, an addition and a removal too", async () => {
      const renamed = await seeded();
      await renamed.backend.changeDetail({
        kind: "rename",
        name: "Email",
        to: "Work email",
      });
      expect((await rows(renamed))[2]).toEqual(["Work email"]);

      const added = await seeded();
      await added.backend.changeDetail({
        kind: "add",
        detail: { name: "Telegram", value: "@a" },
      });
      expect(await rows(added)).toEqual([
        HEADER,
        ...predefinedRows,
        ["Telegram", "@a"],
      ]);

      const removed = await seeded();
      const out = await removed.backend.changeDetail({
        kind: "remove",
        name: "Email",
      });
      expect(await details(removed)).toEqual(
        predefined.filter((d) => d.name !== "Email"),
      );
      await removed.backend.changeDetail({
        kind: "restore",
        detail: { name: "Email", value: "" },
        position: 1,
        ...out,
        after: out?.after ?? "",
      });
      expect(await details(removed)).toEqual(predefined);
    });

    it.each([
      ["RowNotFound", { kind: "value", name: "Fax", value: "1" }],
      ["RowNotFound", { kind: "rename", name: "Fax", to: "Telex" }],
      ["RowNotFound", { kind: "remove", name: "Fax" }],
      ["Duplicate", { kind: "rename", name: "Phone", to: " github " }],
      ["Duplicate", { kind: "add", detail: { name: "PHONE", value: "2" } }],
      ["SchemaInvalid", { kind: "rename", name: "Phone", to: "  " }],
      ["SchemaInvalid", { kind: "add", detail: { name: "", value: "2" } }],
    ] as const)(
      "refuses with %s and writes nothing: %j",
      async (code, change) => {
        for (const table of [HAND_EDITED, undefined]) {
          const h = await seeded(table);
          const before = await rows(h);
          await expectTrackerError(h.backend.changeDetail(change), code);
          expect(await rows(h)).toEqual(before);
        }
      },
    );
  });
}
