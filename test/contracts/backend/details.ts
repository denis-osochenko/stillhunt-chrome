/**
 * my-details PRD §4, §6, §9 and M5-M12: the My details tab, through the
 * TrackerBackend methods. Every backend must pass these.
 */
import { describe, expect, it } from "vitest";
import { predefinedDetails } from "@/tracker/details";
import type { Cell, TrackerTables } from "@/tracker/parse";
import {
  baseTables,
  type ContractCtx,
  type ContractHarness,
  normTable,
} from "./harness";

const HEADER: Cell[] = ["Name", "Value"];

/** A hand-edited tab: extra columns, an ignored row, a repeated name. */
const EDITED: Cell[][] = [
  HEADER,
  ["Full name", "Alex", "", "keep A"],
  ["", "no name here", "keep B"],
  ["Email", "a@x.io", "keep C"],
  ["email", "dup", "keep D"],
  ["Phone", "+48 1", "", "", "keep E"],
];

/** Clean tab: no extra columns, no repeats. */
const CLEAN: Cell[][] = [
  HEADER,
  ["Full name", "Alex"],
  ["Email", "a@x.io"],
  ["Phone", "+48 1"],
  ["Website", ""],
];

const withDetails = (details?: Cell[][]): TrackerTables => ({
  ...baseTables(),
  ...(details === undefined ? {} : { details }),
});

async function listOf(h: ContractHarness) {
  return (await h.backend.load()).details;
}

/** The stored tab as trimmed text (trailing blanks dropped). */
async function storedTab(h: ContractHarness): Promise<string[][]> {
  return normTable((await h.read()).details);
}

export function detailsGroups(ctx: ContractCtx): void {
  const { setup, expectRefused } = ctx;

  describe("details", () => {
    it("a missing tab reads as the predefined names, and reading writes nothing", async () => {
      const h = await setup();
      expect(await listOf(h)).toEqual(predefinedDetails());
      expect(await listOf(h)).toEqual(predefinedDetails());
      expect(await storedTab(h)).toEqual([]);
    });

    it("a blank tab reads as the predefined names and stays blank", async () => {
      const h = await setup(withDetails([[], ["", ""]]));
      expect(await listOf(h)).toEqual(predefinedDetails());
      expect(await storedTab(h)).toEqual([]);
    });

    it("a header-only tab reads as no details", async () => {
      const h = await setup(withDetails([HEADER]));
      expect(await listOf(h)).toEqual([]);
      expect(await storedTab(h)).toEqual([["Name", "Value"]]);
    });

    it("reads the rows in sheet order, skipping rows without a name and repeats", async () => {
      const h = await setup(withDetails(EDITED));
      expect(await listOf(h)).toEqual([
        { name: "Full name", value: "Alex" },
        { name: "Email", value: "a@x.io" },
        { name: "Phone", value: "+48 1" },
      ]);
    });

    it("the first change on a missing tab creates it with the predefined names and that change", async () => {
      const h = await setup();
      await h.backend.setDetailValue("Phone", "+48 555 010 199");
      expect(await listOf(h)).toEqual(
        predefinedDetails().map((d) =>
          d.name === "Phone" ? { ...d, value: "+48 555 010 199" } : d,
        ),
      );
      const tab = await storedTab(h);
      expect(tab[0]).toEqual(["Name", "Value"]);
      expect(tab).toHaveLength(1 + predefinedDetails().length);
    });

    it("the first change on a blank tab does the same", async () => {
      const h = await setup(withDetails([[], ["", ""]]));
      await h.backend.setDetailValue("Email", "a@x.io");
      expect(await listOf(h)).toEqual(
        predefinedDetails().map((d) =>
          d.name === "Email" ? { ...d, value: "a@x.io" } : d,
        ),
      );
    });

    it("a header-only tab stays initialised: an add lands after the header, and an empty tab stays empty", async () => {
      const h = await setup(withDetails([HEADER]));
      await h.backend.addDetail("Website", "x.io");
      expect(await listOf(h)).toEqual([{ name: "Website", value: "x.io" }]);
      await h.backend.removeDetail("Website");
      expect(await listOf(h)).toEqual([]);
      expect(await storedTab(h)).toEqual([["Name", "Value"]]);
    });

    it("setDetailValue writes only the Value cell and keeps the rest of the tab", async () => {
      const h = await setup(withDetails(EDITED));
      await h.backend.setDetailValue("Phone", "+48 555");
      expect(await storedTab(h)).toEqual(
        normTable([
          HEADER,
          ["Full name", "Alex", "", "keep A"],
          ["", "no name here", "keep B"],
          ["Email", "a@x.io", "keep C"],
          ["email", "dup", "keep D"],
          ["Phone", "+48 555", "", "", "keep E"],
        ]),
      );
    });

    it("renameDetail writes only the Name cell and keeps the rest of the tab", async () => {
      const h = await setup(withDetails(EDITED));
      await h.backend.renameDetail("Full name", "Name");
      expect((await storedTab(h))[1]).toEqual(["Name", "Alex", "", "keep A"]);
      expect((await storedTab(h))[2]).toEqual(["", "no name here", "keep B"]);
      expect((await storedTab(h))[4]).toEqual(["email", "dup", "keep D"]);
      expect((await listOf(h))[0]).toEqual({ name: "Name", value: "Alex" });
    });

    it("addDetail goes after the last used row, leaving the rows above unchanged", async () => {
      const h = await setup(withDetails(EDITED));
      await h.backend.addDetail("Website", "x.io");
      expect(await storedTab(h)).toEqual(
        normTable([...EDITED, ["Website", "x.io"]]),
      );
    });

    it("removeDetail removes the row with its extra columns and leaves the rest", async () => {
      const h = await setup(withDetails(CLEAN));
      await h.backend.removeDetail("Email");
      expect(await storedTab(h)).toEqual(
        normTable([
          HEADER,
          ["Full name", "Alex"],
          ["Phone", "+48 1"],
          ["Website", ""],
        ]),
      );
    });

    it("restoreDetail puts a removed detail back after the named one, and at the ends for null and unknown names", async () => {
      const h = await setup(withDetails(CLEAN));
      await h.backend.removeDetail("Email");
      await h.backend.restoreDetail("Email", "a@x.io", "Full name");
      expect((await listOf(h)).map((d) => d.name)).toEqual([
        "Full name",
        "Email",
        "Phone",
        "Website",
      ]);
      await h.backend.restoreDetail("Top", "", null);
      expect((await listOf(h))[0]).toEqual({ name: "Top", value: "" });
      await h.backend.restoreDetail("Last", "z", "Gone");
      expect((await listOf(h)).slice(-1)[0]).toEqual({
        name: "Last",
        value: "z",
      });
    });

    it("a value is stored as text and comes back unchanged", async () => {
      const values = {
        "Full name": "+48 555 010",
        Email: "0012",
        Phone: "=1+1",
        LinkedIn: "2026-03-01",
        GitHub: "12.5",
      };
      const h = await setup();
      for (const [name, value] of Object.entries(values))
        await h.backend.setDetailValue(name, value);
      const loaded = new Map(
        (await listOf(h)).map((d) => [d.name, d.value] as const),
      );
      for (const [name, value] of Object.entries(values))
        expect(loaded.get(name)).toBe(value);
    });

    it("a value is trimmed and kept on one line", async () => {
      const h = await setup(withDetails(CLEAN));
      await h.backend.setDetailValue("Phone", "  a\nb  ");
      expect((await listOf(h)).find((d) => d.name === "Phone")?.value).toBe(
        "a b",
      );
    });

    it("refuses an unknown name with RowNotFound and writes nothing", async () => {
      const h = await setup(withDetails(CLEAN));
      await expectRefused(
        h,
        () => h.backend.renameDetail("Fax", "Telefax"),
        "RowNotFound",
      );
      await expectRefused(
        h,
        () => h.backend.setDetailValue("Fax", "1"),
        "RowNotFound",
      );
      await expectRefused(
        h,
        () => h.backend.removeDetail("Fax"),
        "RowNotFound",
      );
    });

    it("refuses a name already used, ignoring case and spaces, with Duplicate", async () => {
      const h = await setup(withDetails(CLEAN));
      await expectRefused(
        h,
        () => h.backend.renameDetail("Phone", " full   NAME "),
        "Duplicate",
      );
      await expectRefused(
        h,
        () => h.backend.addDetail(" EMAIL ", ""),
        "Duplicate",
      );
      await expectRefused(
        h,
        () => h.backend.restoreDetail("Phone", "", "Full name"),
        "Duplicate",
      );
    });

    it("refuses an empty or too long name or value with SchemaInvalid", async () => {
      const h = await setup(withDetails(CLEAN));
      await expectRefused(
        h,
        () => h.backend.renameDetail("Phone", "   "),
        "SchemaInvalid",
      );
      await expectRefused(
        h,
        () => h.backend.renameDetail("Phone", "x".repeat(41)),
        "SchemaInvalid",
      );
      await expectRefused(
        h,
        () => h.backend.setDetailValue("Phone", "x".repeat(501)),
        "SchemaInvalid",
      );
      await expectRefused(
        h,
        () => h.backend.addDetail("", "x"),
        "SchemaInvalid",
      );
      await expectRefused(
        h,
        () => h.backend.restoreDetail("  ", "", null),
        "SchemaInvalid",
      );
    });

    it("a refused first write on a missing tab leaves the tab missing", async () => {
      const h = await setup();
      await expectRefused(
        h,
        () => h.backend.addDetail("Phone", ""),
        "Duplicate",
      );
      expect(await storedTab(h)).toEqual([]);
    });
  });
}
