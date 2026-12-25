import { describe, expect, it } from "vitest";
import { partsOf } from "@@/test/helpers/xlsx";
import { formattingVersion, ruleSpecs } from "@/tracker/colors";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";
import { parseTracker } from "@/tracker/parse";
import { parseSettings } from "@/tracker/tabs";
import type { StatusMode } from "@/tracker/types";
import {
  attr,
  child,
  childrenOf,
  textOf,
  type XmlElement,
} from "./container/xml";
import { Workbook } from "./book/workbook";
import { newWorkbook } from "./template";
import { replaceRules, ourRules } from "./rules";

const MODES: StatusMode[] = ["single", "history"];

async function open(mode: StatusMode): Promise<Workbook> {
  return Workbook.open(await newWorkbook(mode));
}

async function xmlOf(bytes: Uint8Array, name: string): Promise<string> {
  return (await partsOf(bytes))[name] ?? "";
}

function rulesOf(b: Workbook): Array<Record<string, string | undefined>> {
  return childrenOf(b.main().root, "conditionalFormatting").flatMap((cf) =>
    childrenOf(cf, "cfRule").map((r) => ({
      sqref: attr(cf, "sqref"),
      dxfId: attr(r, "dxfId"),
      priority: attr(r, "priority"),
      formula: textOf(child(r, "formula") as XmlElement),
    })),
  );
}

describe("newWorkbook", () => {
  for (const mode of MODES) {
    it(`makes the four tabs of a tracker in ${mode} mode`, async () => {
      const bytes = await newWorkbook(mode);
      const b = await Workbook.open(bytes);
      expect(b.tabTitles()).toEqual([
        "Tracker",
        "Statuses",
        "Categories",
        "Settings",
      ]);
      const tables = {
        main: b.main().table(),
        statuses: b.tab("Statuses")?.table() ?? [],
        categories: b.tab("Categories")?.table() ?? [],
        settings: b.tab("Settings")?.table() ?? [],
      };
      expect(tables.main).toEqual([[...STANDARD_COLUMNS]]);
      const { schema } = parseTracker(tables);
      expect(schema.statusMode).toBe(mode);
      expect(schema.columns.Status).toBe(3);
      expect(schema.labels).toEqual(SEED_LABELS);
      expect(parseSettings(tables.settings).formattingVersion).toBe(
        formattingVersion(SEED_LABELS, 3, SEED_CATEGORIES, 8),
      );
    });

    it(`writes one colour rule per seed spec in ${mode} mode`, async () => {
      const b = await open(mode);
      expect(ourRules(b)).toHaveLength(
        ruleSpecs(SEED_LABELS, SEED_CATEGORIES).length,
      );
    });

    it(`gives the same rules when replaced with the same input in ${mode} mode`, async () => {
      const b = await open(mode);
      const before = rulesOf(b);
      replaceRules(b, 3, 8, ruleSpecs(SEED_LABELS, SEED_CATEGORIES));
      expect(rulesOf(b)).toEqual(before);
    });
  }

  it("puts the Status dropdown on the Tracker tab in single mode only", async () => {
    const single = await xmlOf(
      await newWorkbook("single"),
      "xl/worksheets/sheet1.xml",
    );
    const history = await xmlOf(
      await newWorkbook("history"),
      "xl/worksheets/sheet1.xml",
    );
    const dv =
      '<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="D2:D1048576"><formula1>Statuses!$A$2:$A$1000</formula1></dataValidation>';
    expect(single).toContain(
      `<dataValidations count="1">${dv}</dataValidations>`,
    );
    expect(history).not.toContain("dataValidations");
  });

  it("puts the Category dropdown on Statuses in both modes", async () => {
    for (const mode of MODES) {
      const xml = await xmlOf(
        await newWorkbook(mode),
        "xl/worksheets/sheet2.xml",
      );
      expect(xml).toContain(
        '<dataValidations count="1"><dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="B2:B1048576"><formula1>Categories!$A$2:$A$1000</formula1></dataValidation></dataValidations>',
      );
    }
  });

  it("pins the Excel-sensitive parts of the file", async () => {
    const parts = await partsOf(await newWorkbook("single"));
    const tracker = parts["xl/worksheets/sheet1.xml"] ?? "";
    expect(tracker).toContain(
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>',
    );
    expect(tracker).toContain('<autoFilter ref="A1:H1"/>');
    const workbook = parts["xl/workbook.xml"] ?? "";
    expect(workbook).toContain(
      '<bookViews><workbookView activeTab="0"/></bookViews>',
    );
    expect(workbook).toContain(
      '<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Tracker!$A$1:$H$1</definedName>',
    );
    for (let n = 1; n <= 4; n++) {
      const xml = parts[`xl/worksheets/sheet${n}.xml`] ?? "";
      expect(xml.match(/<sheetView /g)?.length).toBe(1);
    }
  });

  it("shows the two date columns as dates, and the header in bold grey", async () => {
    const b = await open("single");
    expect(b.styles.formatCode(b.main().styleAt(1, 4))).toBe("yyyy-mm-dd");
    expect(b.styles.formatCode(b.main().styleAt(1, 5))).toBe("yyyy-mm-dd");
    expect(b.styles.fillHex(b.main().styleAt(0, 0))).toBe("#F1F3F4");
  });

  it("fills the Categories tab with the seed colours", async () => {
    const b = await open("single");
    const cats = b.tab("Categories");
    expect(b.styles.fillHex(cats?.styleAt(1, 1) ?? 0)).toBe("#B6D7A8");
    expect(b.styles.fillHex(cats?.styleAt(3, 1) ?? 0)).toBeNull();
  });

  it("holds no dates or user data in its document properties", async () => {
    const parts = await partsOf(await newWorkbook("single"));
    expect(parts["docProps/core.xml"]).not.toMatch(/created|modified/);
  });
});
