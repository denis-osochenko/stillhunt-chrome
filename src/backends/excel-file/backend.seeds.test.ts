import { describe, expect, it } from "vitest";
import { baseTables } from "@@/test/contracts/backend/harness";
import { excelHarness } from "@@/test/helpers/excel-backend";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { ruleSpecs } from "@/tracker/colors";
import { SEED_LABELS } from "@/tracker/labels";
import { ExcelBackend } from "./backend";

const seedColours = SEED_CATEGORIES.map((c) => c.color ?? "");

describe("a Categories tab that exists but is blank", () => {
  it("is painted with the seed fills, keeps the rules, and the next load writes nothing", async () => {
    const h = await excelHarness({
      tables: { ...baseTables(), categories: [] },
    });
    await h.backend.load();
    const t = await h.read();
    expect(t.categories?.slice(1).map((r) => r[1])).toEqual(seedColours);
    expect((await h.readRules()).ours).toBe(
      ruleSpecs(SEED_LABELS, SEED_CATEGORIES).length,
    );
    let writes = 0;
    const write = h.handle.createWritable.bind(h.handle);
    h.handle.createWritable = async () => {
      writes++;
      return write();
    };
    await h.backend.load();
    expect(writes).toBe(0);
  });
});

describe("a missing Statuses tab added on a workbook with only the main tab", () => {
  it.each([
    [
      "addLabels",
      (b: ExcelBackend) => b.addLabels([{ label: "Ghost", category: "" }]),
    ],
    ["setStatusMode single", (b: ExcelBackend) => b.setStatusMode("single")],
  ])(
    "%s adds the Categories tab with its seed fills",
    async (_name, change) => {
      const h = await excelHarness({ tables: { main: baseTables().main } });
      await change(h.backend);
      const t = await h.read();
      expect(t.statuses).toBeDefined();
      expect(t.categories?.slice(1).map((r) => r[1])).toEqual(seedColours);
    },
  );
});
