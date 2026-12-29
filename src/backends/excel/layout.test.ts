import { describe, expect, it } from "vitest";
import { simpleXlsx, MAIN_NS } from "@@/test/helpers/xlsx";
import { dropdownsAsExcelSaves } from "@@/test/fakes/excel/tracker";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { ruleSpecs } from "@/tracker/colors";
import { isOurFormula, ruleFormula } from "@/tracker/formulas";
import { SEED_LABELS } from "@/tracker/labels";
import {
  applyLayout,
  type Layout,
  layoutInPlace,
  paintCategories,
  styleHeader,
  type TrackerSheets,
} from "./layout";
import { newTrackerWorkbook } from "./new-tracker";
import type { Sheet } from "./ooxml/sheet";
import { Workbook } from "./ooxml/workbook";
import {
  attr,
  child,
  childrenOf,
  descendants,
  make,
  setAttr,
  setText,
  textOf,
  type XmlElement,
} from "./ooxml/xml";

const layout: Layout = {
  labels: SEED_LABELS,
  categories: SEED_CATEGORIES,
  statusMode: "single",
  statusColumn: 3,
  width: 8,
};
const specs = ruleSpecs(SEED_LABELS, SEED_CATEGORIES);

const sheetsOf = (wb: Workbook): TrackerSheets => {
  const [main, statuses, categories] = wb.sheets as [Sheet, Sheet, Sheet];
  return { main, statuses, categories };
};
const inPlace = (wb: Workbook, l: Layout = layout) =>
  layoutInPlace(wb, sheetsOf(wb), l);
const apply = (wb: Workbook, l: Layout = layout) =>
  applyLayout(wb, sheetsOf(wb), l);
const reopen = async (wb: Workbook) => Workbook.open(await wb.save());
const fresh = async () => reopen(newTrackerWorkbook("single"));

/** A tracker another program wrote: values only, plus `tail` on the Tracker tab. */
async function bare(tail = "", extra: Record<string, string> = {}) {
  const row = (cells: string[], r: number) =>
    `<row r="${r}">${cells
      .map((c) => `<c t="inlineStr"><is><t>${c}</t></is></c>`)
      .join("")}</row>`;
  return Workbook.open(
    await simpleXlsx({
      sheets: [
        { title: "Tracker", rowsXml: row(["Company", "Title"], 1), tail },
        {
          title: "Statuses",
          rowsXml: row(["Label"], 1) + row(["Saved"], 2) + row(["Offer"], 3),
        },
        {
          title: "Categories",
          rowsXml: row(["Category"], 1) + row(["Saved"], 2),
        },
      ],
      extra,
    }),
  );
}

const the = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error("Not there.");
  return value;
};
const part = (el: XmlElement, name: string) => the(child(el, name));

const rulesOf = (sheet: Sheet) =>
  childrenOf(sheet.peek(), "conditionalFormatting")
    .flatMap((element) =>
      childrenOf(element, "cfRule").map((rule) => ({
        sqref: attr(element, "sqref"),
        priority: Number(attr(rule, "priority")),
        dxfId: attr(rule, "dxfId"),
        formula: textOf(child(rule, "formula") as XmlElement),
      })),
    )
    .sort((a, b) => a.priority - b.priority);

const validationsOf = (sheet: Sheet) => {
  const list = child(sheet.peek(), "dataValidations");
  return (list ? childrenOf(list) : []).map((v) => ({
    sqref: attr(v, "sqref"),
    source: textOf(child(v, "formula1") as XmlElement),
  }));
};

const userRule =
  '<conditionalFormatting sqref="A2:B9"><cfRule type="expression" priority="1"><formula>$A2="x"</formula></cfRule></conditionalFormatting>';
const validations = (...items: string[]) =>
  `<dataValidations count="${items.length}">${items.join("")}</dataValidations>`;
const validation = (sqref: string, source: string) =>
  `<dataValidation type="list" sqref="${sqref}"><formula1>${source}</formula1></dataValidation>`;

describe("applyLayout", () => {
  it("lays out a bare file so that it is in place, also after a save", async () => {
    const wb = await bare();
    expect(inPlace(wb)).toBe(false);
    expect(wb.parts.changed).toBe(false);
    apply(wb);
    expect(inPlace(wb)).toBe(true);
    const again = await reopen(wb);
    expect(inPlace(again)).toBe(true);
    expect(again.parts.changed).toBe(false);
    const { main, statuses } = sheetsOf(again);
    expect(rulesOf(main).map((r) => r.formula)).toEqual(
      specs.map((s) => ruleFormula(s, "D")),
    );
    expect(rulesOf(main).map((r) => r.sqref)).toEqual(
      specs.map(() => "A1:H1048576"),
    );
    expect(
      rulesOf(main).map((r) => again.styles.dxfFill(Number(r.dxfId))),
    ).toEqual(specs.map((s) => s.color));
    expect(validationsOf(main)).toEqual([
      { sqref: "D2:D1048576", source: "Statuses!$A$2:$A$3" },
    ]);
    expect(validationsOf(statuses)).toEqual([
      { sqref: "B2:B1048576", source: "Categories!$A$2:$A$2" },
    ]);
    expect(attr(part(main.peek(), "autoFilter"), "ref")).toBe("A1:H1");
  });

  it("changes nothing when all is in place", async () => {
    const wb = await fresh();
    apply(wb);
    expect(wb.parts.changed).toBe(false);
  });

  it("keeps a user's rules after ours, in their order", async () => {
    const wb = await bare(
      userRule +
        '<conditionalFormatting sqref="C1:C5"><cfRule type="duplicateValues" priority="2"/></conditionalFormatting>',
    );
    apply(wb);
    const rules = childrenOf(sheetsOf(wb).main.peek(), "conditionalFormatting");
    const all = rules.flatMap((e) =>
      childrenOf(e, "cfRule").map((r) => ({
        sqref: attr(e, "sqref"),
        type: attr(r, "type"),
        priority: Number(attr(r, "priority")),
      })),
    );
    const users = all.filter((r) => r.sqref !== "A1:H1048576");
    expect(users.map((r) => r.sqref)).toEqual(["A2:B9", "C1:C5"]);
    expect(users.map((r) => r.priority)).toEqual(
      [...users.map((r) => r.priority)].sort((a, b) => a - b),
    );
    expect(the(users[0]).priority).toBeGreaterThan(specs.length);
    expect(new Set(all.map((r) => r.priority)).size).toBe(all.length);
    expect(inPlace(wb)).toBe(true);
  });

  it("is not in place when a user's rule comes before ours", async () => {
    const wb = await fresh();
    const { main } = sheetsOf(wb);
    const root = main.root();
    const own = part(root, "conditionalFormatting");
    const user = make(own, "conditionalFormatting", { sqref: "A2" });
    user.children.push(
      make(own, "cfRule", { type: "duplicateValues", priority: "0" }),
    );
    root.children.splice(root.children.indexOf(own), 0, user);
    expect(inPlace(wb)).toBe(false);
    apply(wb);
    expect(inPlace(wb)).toBe(true);
  });

  it("replaces the rules of a Google download", async () => {
    const formula = ruleFormula(the(specs[0]), "D").replaceAll('"', "&quot;");
    const wb = await bare(
      `<conditionalFormatting sqref="A1:Z1000"><cfRule type="expression" priority="1"><formula>${formula.replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</formula></cfRule></conditionalFormatting>` +
        validations(validation("D2:D1000", "'Statuses'!$A$2:$A$1000")),
    );
    apply(wb);
    const { main } = sheetsOf(wb);
    expect(rulesOf(main)).toHaveLength(specs.length);
    expect(rulesOf(main).every((r) => isOurFormula(r.formula))).toBe(true);
    expect(validationsOf(main)).toEqual([
      { sqref: "D2:D1048576", source: "Statuses!$A$2:$A$3" },
    ]);
    expect(inPlace(wb)).toBe(true);
  });

  it("follows labels, colours, width and Status column", async () => {
    const changes: Partial<Layout>[] = [
      { labels: [...SEED_LABELS, { label: "Ghosted", category: "Closed" }] },
      {
        categories: SEED_CATEGORIES.map((c) =>
          c.name === "Offer" ? { ...c, color: "#FF0000" } : c,
        ),
      },
      { width: 10 },
      { statusColumn: 4 },
    ];
    for (const change of changes) {
      const wb = await fresh();
      const wanted = { ...layout, ...change };
      expect(inPlace(wb, wanted)).toBe(false);
      apply(wb, wanted);
      expect(inPlace(wb, wanted)).toBe(true);
      expect(rulesOf(sheetsOf(wb).main)).toHaveLength(specs.length);
      expect(validationsOf(sheetsOf(wb).main)).toHaveLength(
        change.statusColumn === undefined ? 1 : 2,
      );
    }
  });

  it("follows the number of labels on the Statuses tab", async () => {
    const wb = await fresh();
    sheetsOf(wb).statuses.set(SEED_LABELS.length + 2, 0, "Ghosted");
    expect(inPlace(wb)).toBe(false);
    apply(wb);
    expect(the(validationsOf(sheetsOf(wb).main)[0]).source).toBe(
      `Statuses!$A$2:$A$${SEED_LABELS.length + 2}`,
    );
  });

  it("removes our Status dropdown in history mode and keeps a user's", async () => {
    const wb = await bare(
      validations(
        validation("B2:B9", '"yes,no"'),
        validation("D2:D1048576", "Statuses!$A$2:$A$3"),
      ),
    );
    const history: Layout = { ...layout, statusMode: "history" };
    expect(inPlace(wb, history)).toBe(false);
    apply(wb, history);
    expect(validationsOf(sheetsOf(wb).main)).toEqual([
      { sqref: "B2:B9", source: '"yes,no"' },
    ]);
    expect(inPlace(wb, history)).toBe(true);
  });

  it("drops an emptied list of dropdowns", async () => {
    const wb = await fresh();
    apply(wb, { ...layout, statusMode: "history" });
    expect(child(sheetsOf(wb).main.peek(), "dataValidations")).toBeUndefined();
  });

  it("does not add ours over a user's dropdown on the Status column", async () => {
    const wb = await bare(validations(validation("D2:D50", '"a,b"')));
    apply(wb);
    expect(validationsOf(sheetsOf(wb).main)).toEqual([
      { sqref: "D2:D50", source: '"a,b"' },
    ]);
    expect(inPlace(wb)).toBe(true);
  });

  it("goes around a user's dropdown further down", async () => {
    const wb = await bare(validations(validation("C5:E6", '"a,b"')));
    apply(wb);
    expect(validationsOf(sheetsOf(wb).main)).toEqual([
      { sqref: "C5:E6", source: '"a,b"' },
      { sqref: "D2:D4 D7:D1048576", source: "Statuses!$A$2:$A$3" },
    ]);
    expect(inPlace(wb)).toBe(true);
  });

  it("leaves a user's dropdown with our source on another column", async () => {
    const wb = await bare(
      validations(validation("D2:D9 J2:J9", "Statuses!$A$2:$A$3")),
    );
    apply(wb);
    expect(validationsOf(sheetsOf(wb).main)).toEqual([
      { sqref: "J2:J9", source: "Statuses!$A$2:$A$3" },
      { sqref: "D2:D1048576", source: "Statuses!$A$2:$A$3" },
    ]);
  });

  describe("dropdowns as Excel saves them, in extLst", () => {
    const EXT =
      '<extLst><ext uri="{y}" xmlns:x14="x14"><x14:slicerList/></ext></extLst>';
    const history: Layout = { ...layout, statusMode: "history" };
    const inExt = (sheet: Sheet) => {
      const ext = child(sheet.peek(), "extLst");
      return (ext ? descendants(ext, "dataValidation") : []).map((el) => ({
        sqref: textOf(part(el, "sqref")),
        source: textOf(part(part(el, "formula1"), "f")),
      }));
    };
    const saved = async (tail = "") => {
      const wb = await bare(tail);
      apply(wb);
      for (const sheet of wb.sheets) dropdownsAsExcelSaves(sheet);
      return reopen(wb);
    };

    it("are ours: a tracker saved by Excel is in place", async () => {
      const wb = await saved();
      const { main, statuses } = sheetsOf(wb);
      expect(inExt(main)).toEqual([
        { sqref: "D2:D1048576", source: "Statuses!$A$2:$A$3" },
      ]);
      expect(inExt(statuses)).toHaveLength(1);
      expect(inPlace(wb)).toBe(true);
      expect(wb.parts.changed).toBe(false);
    });

    it("follow a new label, and leave the rest of extLst", async () => {
      const wb = await saved(EXT);
      const { main, statuses } = sheetsOf(wb);
      statuses.set(4, 0, "Ghosted");
      expect(inPlace(wb)).toBe(false);
      apply(wb);
      expect(validationsOf(main)).toEqual([
        { sqref: "D2:D1048576", source: "Statuses!$A$2:$A$4" },
      ]);
      expect(inExt(main)).toEqual([]);
      expect(childrenOf(part(main.peek(), "extLst"))).toHaveLength(1);
      expect(descendants(main.peek(), "slicerList")).toHaveLength(1);
      expect(inPlace(await reopen(wb))).toBe(true);
    });

    it("go in history mode, with the extLst they leave empty", async () => {
      const wb = await saved();
      expect(inPlace(wb, history)).toBe(false);
      apply(wb, history);
      const root = sheetsOf(wb).main.peek();
      expect(child(root, "extLst")).toBeUndefined();
      expect(child(root, "dataValidations")).toBeUndefined();
      expect(inPlace(wb, history)).toBe(true);
    });

    it("keep their other columns, as the user's own", async () => {
      const wb = await saved();
      const { main } = sheetsOf(wb);
      const [own] = descendants(part(main.root(), "extLst"), "dataValidation");
      setText(part(the(own), "sqref"), "D2:D9 J2:J9");
      apply(wb, history);
      expect(inExt(main)).toEqual([
        { sqref: "J2:J9", source: "Statuses!$A$2:$A$3" },
      ]);
    });

    it("with another source are the user's and are gone around", async () => {
      const wb = await bare(
        validations(validation("D5:D6", "Other!$A$2:$A$3")),
      );
      dropdownsAsExcelSaves(sheetsOf(wb).main);
      apply(wb);
      const { main } = sheetsOf(wb);
      expect(inExt(main)).toEqual([
        { sqref: "D5:D6", source: "Other!$A$2:$A$3" },
      ]);
      expect(validationsOf(main)).toEqual([
        { sqref: "D2:D4 D7:D1048576", source: "Statuses!$A$2:$A$3" },
      ]);
      expect(inPlace(wb)).toBe(true);
    });
  });

  it("keeps a user's filter, and adds none beside a table", async () => {
    const wb = await bare('<autoFilter ref="A1:B4"/>');
    apply(wb);
    expect(attr(part(sheetsOf(wb).main.peek(), "autoFilter"), "ref")).toBe(
      "A1:B4",
    );
    const table = await bare('<tableParts count="1"><tablePart/></tableParts>');
    apply(table);
    expect(child(sheetsOf(table).main.peek(), "autoFilter")).toBeUndefined();
  });

  describe("the user's colour rules in extLst", () => {
    /** x14 rules as Excel writes them; a data bar only names its plain twin, without a priority. */
    const x14 = (...priorities: (number | null)[]) =>
      `<extLst><ext uri="{x}"><x14:conditionalFormattings xmlns:x14="x14"><x14:conditionalFormatting>${priorities
        .map((p) =>
          p === null
            ? '<x14:cfRule type="dataBar" id="{b}"/>'
            : `<x14:cfRule type="expression" priority="${p}"/>`,
        )
        .join(
          "",
        )}</x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst>`;
    const plain = (priority: number) =>
      userRule.replace('priority="1"', `priority="${priority}"`);
    const x14Priorities = (wb: Workbook) =>
      descendants(part(sheetsOf(wb).main.peek(), "extLst"), "cfRule").map(
        (rule) => attr(rule, "priority"),
      );
    const plainPriority = (wb: Workbook) =>
      the(rulesOf(sheetsOf(wb).main).find((r) => r.formula === '$A2="x"'))
        .priority;
    const ours = specs.length;

    it("come after ours, in the user's own order", async () => {
      const wb = await bare(plain(2) + x14(1, 3, null));
      expect(inPlace(wb)).toBe(false);
      apply(wb);
      expect(rulesOf(sheetsOf(wb).main).at(-1)?.priority).toBe(ours + 2);
      expect(plainPriority(wb)).toBe(ours + 2);
      expect(x14Priorities(wb)).toEqual([
        String(ours + 1),
        String(ours + 3),
        undefined,
      ]);
      const again = await reopen(wb);
      expect(inPlace(again)).toBe(true);
      expect(again.parts.changed).toBe(false);
    });

    it("that share a priority with ours are out of place", async () => {
      const wb = await bare(x14(ours + 1));
      apply(wb);
      expect(x14Priorities(wb)).toEqual([String(ours + 1)]);
      expect(inPlace(wb)).toBe(true);
      const [rule] = descendants(
        part(sheetsOf(wb).main.root(), "extLst"),
        "cfRule",
      );
      setAttr(the(rule), "priority", String(ours));
      expect(inPlace(wb)).toBe(false);
      apply(wb);
      expect(x14Priorities(wb)).toEqual([String(ours + 1)]);
      expect(inPlace(wb)).toBe(true);
    });
  });

  it("works on a file with prefixed names and no stylesheet", async () => {
    const wb = await bare("", {
      "xl/worksheets/sheet1.xml": `<x:worksheet xmlns:x="${MAIN_NS}"><x:sheetData/></x:worksheet>`,
    });
    apply(wb);
    const again = await reopen(wb);
    expect(inPlace(again)).toBe(true);
    expect(
      childrenOf(sheetsOf(again).main.peek()).every((e) =>
        e.name.startsWith("x:"),
      ),
    ).toBe(true);
  });
});

describe("layoutInPlace after another program", () => {
  it("compares meaning, not XML", async () => {
    const wb = await fresh();
    const { main } = sheetsOf(wb);
    const root = main.root();
    const own = part(root, "conditionalFormatting");
    // One element per rule, attributes reordered, dxf ids renumbered.
    const styles = wb.parts.change("xl/styles.xml").root;
    const dxfs = part(styles, "dxfs");
    dxfs.children.unshift(make(dxfs, "dxf"));
    const split = childrenOf(own, "cfRule").map((rule, i) => {
      setAttr(rule, "dxfId", String(Number(attr(rule, "dxfId")) + 1));
      setAttr(rule, "priority", String((i + 1) * 10));
      rule.attrs.reverse();
      return make(own, "conditionalFormatting", { sqref: "$A$1:$H$1048576" }, [
        rule,
      ]);
    });
    root.children.splice(root.children.indexOf(own), 1, ...split.reverse());
    const formula = part(
      part(root, "dataValidations").children[0] as XmlElement,
      "formula1",
    );
    setText(formula, `'Statuses'!$A$2:$A$${SEED_LABELS.length + 1}`);
    expect(inPlace(await reopen(wb))).toBe(true);
  });

  it("sees a changed fill, order, range and a missing or strict dropdown", async () => {
    const damage: ((root: XmlElement) => void)[] = [
      (root) => {
        const rules = childrenOf(part(root, "conditionalFormatting"));
        const first = the(attr(the(rules[0]), "dxfId"));
        setAttr(the(rules[0]), "dxfId", the(attr(the(rules[1]), "dxfId")));
        setAttr(the(rules[1]), "dxfId", first);
      },
      (root) => {
        const rules = childrenOf(part(root, "conditionalFormatting"));
        setAttr(the(rules[0]), "priority", "99");
      },
      (root) =>
        setAttr(part(root, "conditionalFormatting"), "sqref", "A1:H1000"),
      (root) => {
        root.children = root.children.filter(
          (n) => n !== child(root, "dataValidations"),
        );
      },
      (root) =>
        setAttr(
          the(childrenOf(part(root, "dataValidations"))[0]),
          "showErrorMessage",
          "1",
        ),
    ];
    for (const change of damage) {
      const wb = await fresh();
      change(sheetsOf(wb).main.root());
      expect(inPlace(wb)).toBe(false);
      apply(wb);
      expect(inPlace(wb)).toBe(true);
    }
  });
});

describe("styleHeader and paintCategories", () => {
  it("styles the given columns and keeps a frozen column", async () => {
    const wb = await bare();
    const { main } = sheetsOf(wb);
    const views = main.section("sheetViews");
    const view = make(views, "sheetView", { workbookViewId: "0" });
    view.children.push(make(views, "pane", { xSplit: "1", state: "frozen" }));
    views.children.push(view);
    styleHeader(main, 1, 3);
    expect(main.fillOf(1, 0)).toBeNull();
    expect(main.fillOf(1, 1)).toBe("#F1F3F4");
    expect(main.fillOf(1, 2)).toBe("#F1F3F4");
    const pane = part(view, "pane");
    expect(attr(pane, "xSplit")).toBe("1");
    expect(attr(pane, "ySplit")).toBe("1");
    expect(attr(pane, "topLeftCell")).toBe("B2");
  });

  it("fills column B, leaving an uncoloured category alone", async () => {
    const wb = await bare();
    const { categories } = sheetsOf(wb);
    paintCategories(categories, [
      { name: "a", color: "#FF0000", meaning: "" },
      { name: "b", color: null, meaning: "" },
    ]);
    expect(categories.fillOf(2, 1)).toBe("#FF0000");
    expect(categories.fillOf(3, 1)).toBeNull();
    expect(categories.values()).toHaveLength(2);
  });
});
