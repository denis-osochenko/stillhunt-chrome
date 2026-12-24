import { describe, expect, it } from "vitest";
import { categoriesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { formattingVersion, headerWidth, ruleSpecs } from "@/tracker/colors";
import { SEED_LABELS } from "@/tracker/labels";
import type { TrackerTables } from "@/tracker/parse";
import { SEED_SETTINGS } from "@/tracker/settings";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import {
  baseTables,
  cellAt,
  cellText,
  type ContractCtx,
  HEADER,
  historyTables,
  normTable,
  normTables,
  settingAt,
  STALE_OUR_RULE,
} from "./harness";

export function schemaGroups(ctx: ContractCtx): void {
  const { setup } = ctx;

  describe("ensureSchema", () => {
    it("seeds the settings rows on a blank Settings tab only", async () => {
      const blank = await setup({ main: baseTables().main });
      await blank.backend.ensureSchema();
      const t = await blank.read();
      expect(settingAt(t, "Status mode")).toBe("Single");
      expect(settingAt(t, "Default status")).toBe("Saved");
      expect(settingAt(t, "Fresh posts window (hours)")).toBe("12");
      const seed = baseTables();
      seed.settings = settingsTable({ statusMode: "single" });
      const kept = await setup(seed);
      await kept.backend.ensureSchema();
      expect(settingAt(await kept.read(), "Default status")).toBe("");
    });

    it("appends only the missing standard columns at the right, in standard order", async () => {
      const h = await setup();
      const before = normTable((await h.read()).main);
      await h.backend.ensureSchema();
      const t = await h.read();
      const after = normTable(t.main);
      expect(after[0]).toEqual([...HEADER, "Link", "Salary"]);
      expect(after.slice(1)).toEqual(before.slice(1));
      const { schema } = await h.backend.load();
      expect(schema.columns).toMatchObject({
        Company: 0,
        Notes: 5,
        Link: 7,
        Salary: 8,
      });
      expect(schema.extraHeaders).toEqual(["Referral"]);
    });

    it("appends after the widest data row so unheaded user data keeps no label", async () => {
      const h = await setup({
        main: [
          ["Company", "Title", "Status", "Notes"],
          ["Acme", "Engineer", "Applied", "n", "", "user data"],
          ["Globex", "Designer", "Saved"],
        ],
      });
      await h.backend.ensureSchema();
      const t = await h.read();
      expect(normTable(t.main)[0]).toEqual([
        "Company",
        "Title",
        "Status",
        "Notes",
        "",
        "",
        "Link",
        "Added on",
        "Updated on",
        "Salary",
      ]);
      expect(cellAt(t, 2, "Link")).toBe("");
      expect(cellText(t.main[1]?.[5])).toBe("user data");
      const { schema } = await h.backend.load();
      expect(schema.columns).toMatchObject({ Notes: 3, Link: 6, Salary: 9 });
      expect(schema.extraHeaders).toEqual([]);
    });

    it("twice equals once", async () => {
      const h = await setup({
        main: [
          ["Title", "Company"],
          ["Engineer", "Acme"],
        ],
      });
      await h.backend.ensureSchema();
      const once = normTables(await h.read());
      await h.backend.ensureSchema();
      expect(normTables(await h.read())).toEqual(once);
      expect(once.main[0]).toEqual([
        "Title",
        "Company",
        "Link",
        "Status",
        "Added on",
        "Updated on",
        "Salary",
        "Notes",
      ]);
    });

    it("creates Statuses, Categories and Settings when they are empty", async () => {
      const h = await setup({ main: [[...HEADER]] });
      await h.backend.ensureSchema();
      const t = normTables(await h.read());
      expect(t.categories).toEqual(normTable(categoriesTable(SEED_CATEGORIES)));
      expect(t.statuses).toEqual(normTable(statusesTable(SEED_LABELS)));
      expect(t.settings).toEqual(
        normTable(settingsTable({ statusMode: "single", ...SEED_SETTINGS })),
      );
    });

    it("leaves header-only Statuses and Categories alone", async () => {
      const seed = historyTables();
      seed.statuses = [["Label", "Category"]];
      seed.categories = [["Category", "Color", "Meaning"]];
      const h = await setup(seed);
      const before = normTables(await h.read());
      await h.backend.ensureSchema();
      const after = normTables(await h.read());
      expect(after.statuses).toEqual(before.statuses);
      expect(after.categories).toEqual(before.categories);
      expect(after.settings).toEqual(before.settings);
    });
  });

  describe("ensureFormatting", () => {
    it("is idempotent on stored tables", async () => {
      const h = await setup();
      await h.backend.ensureFormatting();
      const once = normTables(await h.read());
      await h.backend.ensureFormatting();
      expect(normTables(await h.read())).toEqual(once);
      expect(once.main).toEqual(normTable(baseTables().main));
    });

    it("seeds the Categories table when it is missing", async () => {
      const { main, statuses, settings } = baseTables();
      const h = await setup({ main, statuses, settings });
      expect(normTable((await h.read()).categories)).toEqual([]);
      await h.backend.ensureFormatting();
      expect(normTable((await h.read()).categories)).toEqual(
        normTable(categoriesTable(SEED_CATEGORIES)),
      );
    });

    it("keeps a header-only Categories table and colours nothing", async () => {
      const header = [["Category", "Color", "Meaning"]];
      const h = await setup({ ...baseTables(), categories: header });
      await h.backend.ensureFormatting();
      expect(normTable((await h.read()).categories)).toEqual(normTable(header));
      expect((await h.readRules()).ours).toBe(0);
    });

    it("a colour edited in Categories changes the Formatting version", async () => {
      const plain = await setup();
      await plain.backend.ensureFormatting();
      const edited = categoriesTable(SEED_CATEGORIES);
      edited[1] = ["Offer", "#00FF00", "Got an offer"];
      const h = await setup({ ...baseTables(), categories: edited });
      await h.backend.ensureFormatting();
      const { schema } = await h.backend.load();
      expect(schema.categories.find((c) => c.name === "Offer")?.color).toBe(
        "#00FF00",
      );
      const version = (t: TrackerTables) => settingAt(t, "Formatting version");
      const versionOf = h.formattingVersion ?? formattingVersion;
      expect(version(await h.read())).toBe(
        versionOf(
          schema.labels,
          schema.columns.Status ?? -1,
          schema.categories,
          headerWidth((await h.read()).main[0] ?? []),
        ),
      );
      expect(version(await h.read())).not.toBe(version(await plain.read()));
      expect(settingAt(await h.read(), "Status mode")).toBe("Single");
      expect(normTable((await h.read()).categories)).toEqual(normTable(edited));
    });

    it("replaces a stale rule of ours and keeps user rules", async () => {
      const h = await setup(baseTables(), {
        userRules: ["user rule 1", "user rule 2"],
        ourRules: [STALE_OUR_RULE],
      });
      expect(await h.readRules()).toEqual({
        ours: 1,
        user: ["user rule 1", "user rule 2"],
      });
      await h.backend.ensureFormatting();
      const { schema } = await h.backend.load();
      const expected = {
        ours: ruleSpecs(schema.labels, schema.categories).length,
        user: ["user rule 1", "user rule 2"],
      };
      expect(await h.readRules()).toEqual(expected);
      await h.backend.ensureFormatting();
      expect(await h.readRules()).toEqual(expected);
    });
  });
}
