import { describe, expect, it } from "vitest";
import { categoriesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { settingsTable } from "@/tracker/tabs";
import {
  baseTables,
  cellAt,
  type ContractCtx,
  historyTables,
  normTable,
  ref,
  settingAt,
} from "./harness";

export function settingsGroups(ctx: ContractCtx): void {
  const { setup, expectRefused } = ctx;

  describe("setStatusMode", () => {
    it("'history' is stored and loaded, other settings kept", async () => {
      const seed = baseTables();
      seed.settings = settingsTable({
        statusMode: "single",
        formattingVersion: "abcd1234",
      });
      const h = await setup(seed);
      await h.backend.setStatusMode("history");
      expect((await h.backend.load()).schema.statusMode).toBe("history");
      const t = await h.read();
      expect(settingAt(t, "Status mode")).toBe("History");
      // A backend that formats on load rewrites a stale version (formatsOnLoad).
      if (!h.formatsOnLoad)
        expect(settingAt(t, "Formatting version")).toBe("abcd1234");
      await h.backend.setStatus(ref("Acme", "Engineer", 3), "Offer", [
        "Applied",
      ]);
      expect(cellAt(await h.read(), 2, "Status")).toBe("Applied, Offer");
    });

    it("'single' switches back", async () => {
      const h = await setup(historyTables());
      await h.backend.setStatusMode("single");
      expect((await h.backend.load()).schema.statusMode).toBe("single");
    });

    it("works when Settings is empty", async () => {
      const h = await setup({ main: baseTables().main });
      await h.backend.setStatusMode("history");
      expect((await h.backend.load()).schema.statusMode).toBe("history");
    });
  });

  describe("setSetting", () => {
    it("stores the canonical label and round-trips through load", async () => {
      const h = await setup();
      await h.backend.setSetting("defaultStatus", "tech interview");
      expect((await h.backend.load()).schema.settings?.defaultStatus).toBe(
        "Tech interview",
      );
      expect(settingAt(await h.read(), "Default status")).toBe(
        "Tech interview",
      );
      await h.backend.setSetting("defaultStatus", "");
      expect((await h.backend.load()).schema.settings?.defaultStatus).toBe("");
    });

    it("stores freshHours, keeping other settings", async () => {
      const seed = baseTables();
      seed.settings = settingsTable({
        statusMode: "history",
        formattingVersion: "abcd1234",
        freshHours: "12",
      });
      const h = await setup(seed);
      await h.backend.setSetting("freshHours", "24");
      const t = await h.read();
      expect(settingAt(t, "Fresh posts window (hours)")).toBe("24");
      expect(settingAt(t, "Status mode")).toBe("History");
      expect(settingAt(t, "Formatting version")).toBe("abcd1234");
      expect((await h.backend.load()).schema.settings?.freshHours).toBe("24");
    });

    it.each([
      ["defaultStatus", "No such label"],
      ["freshHours", "0"],
      ["freshHours", "abc"],
      ["freshHours", "169"],
    ] as const)("refuses %s=%s with SchemaInvalid", async (key, value) => {
      const h = await setup();
      await expectRefused(
        h,
        () => h.backend.setSetting(key, value),
        "SchemaInvalid",
      );
    });

    it("seeds a blank Settings tab, then writes the value", async () => {
      const h = await setup({ main: baseTables().main });
      await h.backend.setSetting("freshHours", "48");
      const t = await h.read();
      expect(settingAt(t, "Status mode")).toBe("Single");
      expect(settingAt(t, "Default status")).toBe("Saved");
      expect(settingAt(t, "Fresh posts window (hours)")).toBe("48");
    });
  });

  describe("addLabels", () => {
    it("dedupes against existing labels and within the call", async () => {
      const h = await setup();
      const def = {
        label: "Phone screen",
        category: "In progress",
      };
      await h.backend.addLabels([
        def,
        { ...def, label: " phone SCREEN " },
        { ...def, label: "saved" },
      ]);
      await h.backend.addLabels([def]);
      expect((await h.backend.load()).schema.labels).toContainEqual(def);
      const t = await h.read();
      const names = normTable(t.statuses).map((r) =>
        (r[0] ?? "").toLowerCase(),
      );
      expect(names.filter((n) => n === "phone screen")).toHaveLength(1);
      expect(names.filter((n) => n === "saved")).toHaveLength(1);
    });

    it("works when Statuses is empty", async () => {
      const h = await setup({
        main: baseTables().main,
        categories: categoriesTable(SEED_CATEGORIES),
      });
      await h.backend.addLabels([{ label: "Phone screen", category: "Offer" }]);
      const { schema } = await h.backend.load();
      expect(schema.labels).toContainEqual({
        label: "Phone screen",
        category: "Offer",
      });
    });

    it("refuses an empty or comma label with SchemaInvalid", async () => {
      const h = await setup();
      await expectRefused(
        h,
        () =>
          h.backend.addLabels([
            { label: "Good", category: "Offer" },
            { label: "a, b", category: "Offer" },
          ]),
        "SchemaInvalid",
      );
      await expectRefused(
        h,
        () => h.backend.addLabels([{ label: " ", category: "Offer" }]),
        "SchemaInvalid",
      );
    });
  });
}
