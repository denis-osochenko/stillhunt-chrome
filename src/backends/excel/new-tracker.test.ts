import { describe, expect, it } from "vitest";
import { categoriesNamesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { ruleSpecs } from "@/tracker/colors";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS } from "@/tracker/settings";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import type { StatusMode } from "@/tracker/types";
import { layoutInPlace } from "./layout";
import { newTrackerWorkbook } from "./new-tracker";
import type { Sheet } from "./ooxml/sheet";
import { Workbook } from "./ooxml/workbook";
import { attr, child, childrenOf, textOf, type XmlElement } from "./ooxml/xml";
import { excelRuleFormula } from "./rule-formula";

const reopened = async (mode: StatusMode) =>
  Workbook.open(await newTrackerWorkbook(mode).save());

const sheetsOf = (wb: Workbook) => {
  const [main, statuses, categories] = wb.sheets as [Sheet, Sheet, Sheet];
  return { main, statuses, categories };
};

const layoutOf = (statusMode: StatusMode) => ({
  labels: SEED_LABELS,
  categories: SEED_CATEGORIES,
  statusMode,
  statusColumn: 3,
  width: 8,
});

const at = (el: XmlElement, ...path: string[]) =>
  path.reduce((found, name) => child(found, name) as XmlElement, el);

describe("newTrackerWorkbook", () => {
  it("has the four tabs with the seed", async () => {
    const wb = await reopened("history");
    expect(wb.sheets.map((s) => s.title)).toEqual([
      "Tracker",
      "Statuses",
      "Categories",
      "Settings",
    ]);
    const [main, statuses, categories, settings] = wb.sheets.map((s) =>
      s.values(),
    );
    expect(main).toEqual([[...STANDARD_COLUMNS]]);
    expect(statuses).toEqual(statusesTable(SEED_LABELS));
    // Empty cells are not written.
    expect(categories).toEqual(
      categoriesNamesTable().map((r) => r.map((c) => c || null)),
    );
    expect(settings).toEqual(
      settingsTable({ statusMode: "history", ...SEED_SETTINGS }),
    );
  });

  it("paints the categories and styles and freezes every header", async () => {
    const wb = await reopened("single");
    const { categories } = sheetsOf(wb);
    SEED_CATEGORIES.forEach((c, i) =>
      expect(categories.fillOf(i + 2, 1)).toBe(c.color),
    );
    for (const sheet of wb.sheets) {
      const width = sheet.values()[0]?.length ?? 0;
      for (let col = 0; col < width; col++)
        expect(sheet.fillOf(1, col)).toBe("#F1F3F4");
      expect(sheet.fillOf(1, width)).toBeNull();
      const pane = at(sheet.peek(), "sheetViews", "sheetView", "pane");
      expect(attr(pane, "state")).toBe("frozen");
      expect(attr(pane, "ySplit")).toBe("1");
      const cols = childrenOf(at(sheet.peek(), "cols"), "col");
      expect(cols).toHaveLength(width);
      for (const col of cols)
        expect(Number(attr(col, "width"))).toBeGreaterThanOrEqual(10);
    }
  });

  it("has a filter, the dropdowns and the colour rules", async () => {
    const wb = await reopened("single");
    const { main, statuses } = sheetsOf(wb);
    const root = main.peek();
    expect(attr(at(root, "autoFilter"), "ref")).toBe("A1:H1");
    const rules = childrenOf(root, "conditionalFormatting").flatMap((e) =>
      childrenOf(e, "cfRule"),
    );
    expect(rules.map((r) => textOf(at(r, "formula")))).toEqual(
      ruleSpecs(SEED_LABELS, SEED_CATEGORIES).map((s) =>
        excelRuleFormula(s, "D"),
      ),
    );
    const dropdown = (sheet: Sheet) => {
      const v = at(sheet.peek(), "dataValidations", "dataValidation");
      return [attr(v, "sqref"), textOf(at(v, "formula1"))];
    };
    expect(dropdown(main)).toEqual([
      "D2:D1048576",
      `Statuses!$A$2:$A$${SEED_LABELS.length + 1}`,
    ]);
    expect(dropdown(statuses)).toEqual([
      "B2:B1048576",
      `Categories!$A$2:$A$${SEED_CATEGORIES.length + 1}`,
    ]);
  });

  it("is in place in both modes, and history has no Status dropdown", async () => {
    for (const mode of ["single", "history"] as const) {
      const wb = await reopened(mode);
      expect(layoutInPlace(wb, sheetsOf(wb), layoutOf(mode))).toBe(true);
      expect(wb.parts.changed).toBe(false);
      expect(
        child(sheetsOf(wb).main.peek(), "dataValidations") !== undefined,
      ).toBe(mode === "single");
    }
  });
});
