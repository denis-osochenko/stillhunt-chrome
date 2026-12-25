import { describe, expect, it } from "vitest";
import { partsOf, workbookParts, zipOf } from "@@/test/helpers/xlsx";
import type { RuleSpec } from "@/tracker/colors";
import {
  attr,
  child,
  childrenOf,
  textOf,
  type XmlElement,
} from "./container/xml";
import { Workbook } from "./book/workbook";
import {
  ourRules,
  paintCategories,
  replaceRules,
  styleHeader,
  syncCategoryDropdown,
  syncStatusDropdown,
} from "./rules";

const RULE_A: RuleSpec = {
  kind: "category",
  category: "Offer",
  labels: ["Offer"],
  color: "#B6D7A8",
};
const RULE_B: RuleSpec = {
  kind: "category",
  category: "Closed",
  labels: ["Rejected"],
  color: "#E8EAED",
};
const OURS_TEXT = 'AND(N("stillhunt:v1")=0,ROW()&gt;1,ROW()=0)';

/** A tracker with the given raw markup after each tab's rows (sheet1 Tracker, sheet2 Statuses, sheet3 Categories). */
async function book(
  tracker = "",
  statuses = "",
  categories = "",
): Promise<Workbook> {
  return Workbook.open(
    await zipOf(
      workbookParts({
        sheets: [
          {
            title: "Tracker",
            rows: [
              ["Company", "Title", "Link", "Status"],
              ["Acme", "Engineer", null, "Saved"],
            ],
            extra: tracker,
          },
          {
            title: "Statuses",
            rows: [
              ["Label", "Category"],
              ["Saved", "Saved"],
            ],
            extra: statuses,
          },
          {
            title: "Categories",
            rows: [
              ["Category", "Color", "Meaning"],
              ["Offer", null, "Got one"],
            ],
            extra: categories,
          },
        ],
      }),
    ),
  );
}

/** The raw XML of one sheet, as the saved file has it (sheet1 is the Tracker tab). */
async function xmlOf(b: Workbook, n = 1): Promise<string> {
  const parts = await partsOf(await b.save());
  return parts[`xl/worksheets/sheet${n}.xml`] ?? "";
}

/** The colour rules of the Tracker tab, in document order. */
function rulesOf(b: Workbook): Array<Record<string, string | undefined>> {
  return childrenOf(b.main().root, "conditionalFormatting").flatMap((cf) =>
    childrenOf(cf, "cfRule").map((r) => ({
      sqref: attr(cf, "sqref"),
      type: attr(r, "type"),
      dxfId: attr(r, "dxfId"),
      priority: attr(r, "priority"),
      formula: textOf(child(r, "formula") as XmlElement),
    })),
  );
}

const userRule = (priority: number, formula: string): string =>
  `<cfRule type="expression" dxfId="0" priority="${priority}"><formula>${formula}</formula></cfRule>`;

const ourCf = (sqref: string, rules: string): string =>
  `<conditionalFormatting sqref="${sqref}">${rules}</conditionalFormatting>`;

const ours = (priority: number): string =>
  `<cfRule type="expression" dxfId="0" priority="${priority}"><formula>${OURS_TEXT}</formula></cfRule>`;

const ourDv = (formula: string, sqref = "D2:D1048576"): string =>
  `<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="${sqref}"><formula1>${formula}</formula1></dataValidation>`;

describe("replaceRules", () => {
  it("keeps a user's rule beside ours and puts ours above every priority", async () => {
    const b = await book(
      `<conditionalFormatting sqref="A2:A10">${userRule(3, '$A2="x"')}</conditionalFormatting>`,
    );
    replaceRules(b, 3, 8, [RULE_A, RULE_B]);
    expect(rulesOf(b)).toEqual([
      {
        sqref: "A2:A10",
        type: "expression",
        dxfId: "0",
        priority: "3",
        formula: '$A2="x"',
      },
      {
        sqref: "A1:H1048576",
        type: "expression",
        dxfId: "0",
        priority: "4",
        formula: rulesOf(b)[1]?.formula,
      },
      {
        sqref: "A1:H1048576",
        type: "expression",
        dxfId: "1",
        priority: "5",
        formula: rulesOf(b)[2]?.formula,
      },
    ]);
    expect(ourRules(b)).toHaveLength(2);
  });

  it("keeps a user's rule inside the same element and replaces only ours", async () => {
    const b = await book(ourCf("A2:A10", userRule(2, '$A2="x"') + ours(1)));
    replaceRules(b, 3, 8, [RULE_A]);
    const rules = rulesOf(b);
    expect(rules[0]).toEqual({
      sqref: "A2:A10",
      type: "expression",
      dxfId: "0",
      priority: "2",
      formula: '$A2="x"',
    });
    expect(rules).toHaveLength(2);
    expect(rules[1]?.priority).toBe("3");
    expect(ourRules(b)).toHaveLength(1);
  });

  it("removes an element that held only ours", async () => {
    const b = await book(ourCf("A1:H1048576", ours(1)));
    replaceRules(b, 3, 8, []);
    expect(ourRules(b)).toHaveLength(0);
    expect(await xmlOf(b)).not.toContain("conditionalFormatting");
  });

  it("gives the same bytes and no second dxf when run twice", async () => {
    const b = await book();
    replaceRules(b, 3, 8, [RULE_A, RULE_B]);
    const first = await partsOf(await b.save());
    replaceRules(b, 3, 8, [RULE_A, RULE_B]);
    const second = await partsOf(await b.save());
    expect(second["xl/worksheets/sheet1.xml"]).toBe(
      first["xl/worksheets/sheet1.xml"],
    );
    expect(second["xl/styles.xml"]).toBe(first["xl/styles.xml"]);
    expect(second["xl/styles.xml"]).toContain('<dxfs count="2">');
  });
});

describe("ourRules", () => {
  it("counts our rules on the Tracker tab only", async () => {
    const b = await book(
      ourCf("A1:H1048576", ours(1)),
      ourCf("A1:H1048576", ours(1)),
    );
    expect(ourRules(b)).toHaveLength(1);
  });
});

describe("syncStatusDropdown", () => {
  it("adds ours in single mode, once", async () => {
    const b = await book();
    syncStatusDropdown(b, 3, "single");
    syncStatusDropdown(b, 3, "single");
    expect(await xmlOf(b)).toContain(
      '<dataValidations count="1"><dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="D2:D1048576"><formula1>Statuses!$A$2:$A$1000</formula1></dataValidation></dataValidations>',
    );
  });

  it("rewrites ours when its source starts below row 2", async () => {
    const b = await book(
      `<dataValidations count="1">${ourDv("Statuses!$A$3:$A")}</dataValidations>`,
    );
    syncStatusDropdown(b, 3, "single");
    const xml = await xmlOf(b);
    expect(xml).toContain(
      '<dataValidations count="1"><dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="D2:D1048576"><formula1>Statuses!$A$2:$A$1000</formula1></dataValidation></dataValidations>',
    );
    expect(xml).not.toContain("$A$3");
  });

  it("does not add ours when a user's validation covers the first data cell", async () => {
    const user =
      '<dataValidation type="list" sqref="D1:D50"><formula1>"Saved,Applied"</formula1></dataValidation>';
    const b = await book(
      `<dataValidations count="1">${user}</dataValidations>`,
    );
    syncStatusDropdown(b, 3, "single");
    expect(await xmlOf(b)).toContain(
      `<dataValidations count="1">${user}</dataValidations>`,
    );
  });

  it("removes ours in history mode and keeps a user's validation", async () => {
    const user =
      '<dataValidation type="list" allowBlank="1" sqref="F2:F100"><formula1>"Yes,No"</formula1></dataValidation>';
    const b = await book(
      `<dataValidations count="2">${user}${ourDv("Statuses!$A$2:$A$1000")}</dataValidations>`,
    );
    syncStatusDropdown(b, 3, "history");
    expect(await xmlOf(b)).toContain(
      `<dataValidations count="1">${user}</dataValidations>`,
    );
  });

  it("drops an empty dataValidations in history mode", async () => {
    const b = await book(
      `<dataValidations count="1">${ourDv("Statuses!$A$2:$A$1000")}</dataValidations>`,
    );
    syncStatusDropdown(b, 3, "history");
    expect(await xmlOf(b)).not.toContain("dataValidations");
  });
});

/** Excel's extLst form of a list validation: `x14:dataValidation` with its list in `xm:f` and its cells in `xm:sqref`. */
function x14Dv(sqref: string, list: string, user = false): string {
  return (
    `<x14:dataValidation type="list" allowBlank="1" showErrorMessage="${user ? 1 : 0}">` +
    `<x14:formula1><xm:f>${list}</xm:f></x14:formula1><xm:sqref>${sqref}</xm:sqref></x14:dataValidation>`
  );
}

/** A worksheet extLst holding the given x14 validations, as Excel writes it. */
function x14Ext(...dvs: string[]): string {
  return (
    '<extLst><ext uri="{CCE6A557-97BC-4b89-ADB6-D295E7DD8D47}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">' +
    `<x14:dataValidations count="${dvs.length}">${dvs.join("")}</x14:dataValidations></ext></extLst>`
  );
}

describe("syncStatusDropdown with x14 validations", () => {
  it("counts ours in extLst as covering, so no second dropdown is added", async () => {
    const b = await book(x14Ext(x14Dv("D2:D1048576", "Statuses!$A$2:$A$1000")));
    syncStatusDropdown(b, 3, "single");
    const xml = await xmlOf(b);
    expect(xml).not.toContain("<dataValidations");
    expect(xml.match(/<x14:dataValidation /g)?.length).toBe(1);
  });

  it("repairs the start row of ours in extLst where it is", async () => {
    const b = await book(x14Ext(x14Dv("D2:D1048576", "Statuses!$A$3:$A$1000")));
    syncStatusDropdown(b, 3, "single");
    const xml = await xmlOf(b);
    expect(xml).toContain("<xm:f>Statuses!$A$2:$A$1000</xm:f>");
    expect(xml).not.toContain("$A$3");
  });

  it("removes ours from extLst in history mode, then the empty group, ext and extLst", async () => {
    const b = await book(x14Ext(x14Dv("D2:D1048576", "Statuses!$A$2:$A$1000")));
    syncStatusDropdown(b, 3, "history");
    const xml = await xmlOf(b);
    expect(xml).not.toContain("extLst");
    expect(xml).not.toContain("x14:dataValidations");
  });

  it("keeps a user's x14 validation and its count in history mode", async () => {
    const user = x14Dv("F2:F100", '"Yes,No"', true);
    const b = await book(
      x14Ext(user, x14Dv("D2:D1048576", "Statuses!$A$2:$A$1000")),
    );
    syncStatusDropdown(b, 3, "history");
    const xml = await xmlOf(b);
    expect(xml).toContain('<x14:dataValidations count="1">' + user);
  });

  it("does not add ours when a user's x14 validation covers the first data cell", async () => {
    const user = x14Dv("D1:D50", '"Saved,Applied"', true);
    const b = await book(x14Ext(user));
    syncStatusDropdown(b, 3, "single");
    const xml = await xmlOf(b);
    expect(xml).not.toContain("<dataValidations");
    expect(xml).toContain(user);
  });
});

describe("syncStatusDropdown in history mode keeps the user's lists", () => {
  const SOURCE = "Statuses!$A$2:$A$1000";

  it("keeps a list that reads Statuses on another column", async () => {
    const user = ourDv(SOURCE, "I2:I100");
    const b = await book(
      `<dataValidations count="2">${user}${ourDv(SOURCE)}</dataValidations>`,
    );
    syncStatusDropdown(b, 3, "history");
    expect(await xmlOf(b)).toContain(
      `<dataValidations count="1">${user}</dataValidations>`,
    );
  });

  it("takes the Status column out of a joined sqref and keeps the other column", async () => {
    const b = await book(
      `<dataValidations count="1">${ourDv(SOURCE, "D2:D100 I2:I100")}</dataValidations>`,
    );
    syncStatusDropdown(b, 3, "history");
    expect(await xmlOf(b)).toContain(
      `<dataValidations count="1">${ourDv(SOURCE, "I2:I100")}</dataValidations>`,
    );
  });

  it("splits a range over several columns around the Status column", async () => {
    const b = await book(
      `<dataValidations count="1">${ourDv(SOURCE, "C2:E9")}</dataValidations>`,
    );
    syncStatusDropdown(b, 3, "history");
    expect(await xmlOf(b)).toContain(
      `<dataValidations count="1">${ourDv(SOURCE, "C2:C9 E2:E9")}</dataValidations>`,
    );
  });

  it("keeps the x14 validation of a joined sqref with the other column", async () => {
    const b = await book(
      x14Ext(x14Dv("D2:D100 I2:I100", "Statuses!$A$2:$A$1000")),
    );
    syncStatusDropdown(b, 3, "history");
    const xml = await xmlOf(b);
    expect(xml).toContain("<xm:sqref>I2:I100</xm:sqref>");
    expect(xml).toContain("<xm:f>Statuses!$A$2:$A$1000</xm:f>");
    expect(xml).not.toContain("D2:D100");
  });

  it("keeps a user's x14 list on another column, unchanged", async () => {
    const user = x14Dv("I2:I100", "Statuses!$A$2:$A$1000", true);
    const b = await book(
      x14Ext(user, x14Dv("D2:D1048576", "Statuses!$A$2:$A$1000")),
    );
    syncStatusDropdown(b, 3, "history");
    const xml = await xmlOf(b);
    expect(xml).toContain('<x14:dataValidations count="1">' + user);
  });
});

describe("syncCategoryDropdown", () => {
  it("adds the Category dropdown on Statuses only with add", async () => {
    const b = await book();
    syncCategoryDropdown(b, false);
    expect(await xmlOf(b, 2)).not.toContain("dataValidations");
    syncCategoryDropdown(b, true);
    expect(await xmlOf(b, 2)).toContain(
      '<dataValidations count="1"><dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="B2:B1048576"><formula1>Categories!$A$2:$A$1000</formula1></dataValidation></dataValidations>',
    );
  });

  it("repairs the start row of ours without add", async () => {
    const b = await book(
      "",
      `<dataValidations count="1">${ourDv("Categories!$A$4:$A", "B2:B1048576")}</dataValidations>`,
    );
    syncCategoryDropdown(b, false);
    const xml = await xmlOf(b, 2);
    expect(xml).toContain("<formula1>Categories!$A$2:$A$1000</formula1>");
    expect(xml).not.toContain("$A$4");
  });
});

describe("syncCategoryDropdown with an x14 validation", () => {
  it("repairs ours in the Statuses extLst where it is", async () => {
    const b = await book(
      undefined,
      x14Ext(x14Dv("B2:B1048576", "Categories!$A$3:$A$1000")),
    );
    syncCategoryDropdown(b, false);
    const xml = await xmlOf(b, 2);
    expect(xml).toContain("<xm:f>Categories!$A$2:$A$1000</xm:f>");
    expect(xml).not.toContain("$A$3");
  });
});

describe("styleHeader", () => {
  it("styles every header cell and freezes the first row", async () => {
    const b = await book();
    styleHeader(b, b.main(), 6);
    const header = b.main().styleAt(0, 5);
    expect(b.styles.fillHex(header)).toBe("#F1F3F4");
    expect(b.styles.fillHex(b.main().styleAt(1, 0))).toBeNull();
    expect(await xmlOf(b)).toContain(
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>',
    );
  });
});

describe("paintCategories", () => {
  it("fills column B from row 2 and writes no text", async () => {
    const b = await book();
    const cats = b.tab("Categories");
    if (!cats) throw new Error("no Categories tab");
    paintCategories(b, cats, [
      { name: "Offer", color: "#B6D7A8", meaning: "" },
      { name: "Applied", color: null, meaning: "" },
    ]);
    expect(b.styles.fillHex(cats.styleAt(1, 1))).toBe("#B6D7A8");
    expect(b.styles.fillHex(cats.styleAt(2, 1))).toBeNull();
    expect(b.styles.fillHex(cats.styleAt(0, 1))).toBeNull();
    expect(cats.table()[1]).toEqual(["Offer", null, "Got one"]);
  });
});
