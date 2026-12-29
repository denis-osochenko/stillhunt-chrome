/** Tracker files built from tables, and read back the way the contract suite looks at storage. */
import { normalizeHex } from "@/tracker/categories";
import { isOurFormula } from "@/tracker/formulas";
import type { Cell, TrackerTables } from "@/tracker/parse";
import { categoriesOf, findTabs } from "@/backends/excel/document";
import type { Sheet } from "@/backends/excel/ooxml/sheet";
import { Workbook } from "@/backends/excel/ooxml/workbook";
import {
  attr,
  child,
  childrenOf,
  make,
  setText,
  textOf,
  type XmlElement,
} from "@/backends/excel/ooxml/xml";

export interface FileSeed {
  tables: TrackerTables;
  /** Formulas of colour rules on the tracker tab, in order. */
  rules?: string[];
  /** "rowIndex:columnIndex" of cells of the tracker tab that hold a formula. */
  formulas?: readonly string[];
}

const isEmpty = (t: Cell[][] | undefined) =>
  (t ?? []).every((row) => row.every((c) => c === "" || c === null));

function fill(sheet: Sheet, table: Cell[][]): void {
  table.forEach((row, r) =>
    row.forEach((value, c) => {
      if (value !== "") sheet.set(r + 1, c, value);
    }),
  );
}

/** A workbook with the tables; a side tab without content is left out. */
export function seedWorkbook(seed: FileSeed): Workbook {
  const wb = Workbook.blank();
  const main = wb.addSheet("Tracker");
  fill(main, seed.tables.main);
  for (const key of seed.formulas ?? []) {
    const [r = 0, c = 0] = key.split(":").map(Number);
    const row = main.rowElements().get(r + 1);
    const cell = row && childrenOf(row, "c").find((el) => nameOf(el) === c);
    if (!cell) throw new Error(`No cell for the formula at ${key}`);
    const f = make(cell, "f");
    setText(f, 'A1&""');
    cell.children.unshift(f);
  }
  const { statuses, categories, settings } = seed.tables;
  if (statuses && !isEmpty(statuses)) fill(wb.addSheet("Statuses"), statuses);
  if (categories && !isEmpty(categories)) {
    const sheet = wb.addSheet("Categories");
    // Colours live in the fills.
    fill(
      sheet,
      categories.map((row, i) =>
        i === 0 ? row : [row[0] ?? "", "", row[2] ?? ""],
      ),
    );
    categories.forEach((row, i) => {
      const hex = i > 0 ? normalizeHex(String(row[1] ?? "")) : null;
      if (hex !== null) sheet.setStyle(i + 1, 1, { fill: hex });
    });
  }
  if (settings && !isEmpty(settings)) fill(wb.addSheet("Settings"), settings);
  seed.rules?.forEach((rule, i) => {
    // One element per rule, as Google Sheets writes them.
    const root = main.root();
    const block = make(root, "conditionalFormatting", { sqref: "A1:G1000" });
    const el = make(block, "cfRule", {
      type: "expression",
      priority: String(i + 1),
    });
    const formula = make(el, "formula");
    setText(formula, rule.replace(/^=/, ""));
    el.children.push(formula);
    block.children.push(el);
    root.children.push(block);
  });
  return wb;
}

const nameOf = (cell: { attrs: [string, string][] }): number => {
  const letters = /^[A-Z]+/.exec(
    cell.attrs.find(([name]) => name === "r")?.[1] ?? "",
  )?.[0];
  return (
    [...(letters ?? "")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) -
    1
  );
};

export async function seedFile(
  seed: FileSeed,
): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await seedWorkbook(seed).save());
}

/** The stored tables; category colours as the hex of their fills. */
export async function readTables(bytes: Uint8Array): Promise<TrackerTables> {
  const tabs = findTabs(await Workbook.open(bytes));
  return {
    main: tabs.main.values(),
    ...(tabs.statuses ? { statuses: tabs.statuses.values() } : {}),
    ...(tabs.categories ? { categories: categoriesOf(tabs.categories) } : {}),
    ...(tabs.settings ? { settings: tabs.settings.values() } : {}),
  };
}

/** The colour rules of the tracker tab. */
export async function readRules(
  bytes: Uint8Array,
): Promise<{ ours: number; user: string[] }> {
  const { main } = findTabs(await Workbook.open(bytes));
  const formulas = childrenOf(main.peek(), "conditionalFormatting")
    .flatMap((block) => childrenOf(block, "cfRule"))
    .map((rule) => {
      const f = child(rule, "formula");
      return f ? textOf(f) : "";
    });
  return {
    ours: formulas.filter(isOurFormula).length,
    user: formulas.filter((f) => !isOurFormula(f)),
  };
}

const X14 = "http://schemas.microsoft.com/office/spreadsheetml/2009/9/main";
const XM = "http://schemas.microsoft.com/office/excel/2006/main";

/**
 * Stores the dropdowns whose source is another tab as Excel 2010 and later
 * do: as x14 elements in the sheet's extLst.
 */
export function dropdownsAsExcelSaves(sheet: Sheet): void {
  const root = sheet.root();
  const list = child(root, "dataValidations");
  const sourceOf = (el: XmlElement) => {
    const formula = child(el, "formula1");
    return formula ? textOf(formula) : "";
  };
  const moving = (list ? childrenOf(list, "dataValidation") : []).filter((el) =>
    sourceOf(el).includes("!"),
  );
  if (!list || moving.length === 0) return;
  const target = make(root, "x14:dataValidations", {
    count: String(moving.length),
    "xmlns:xm": XM,
  });
  for (const el of moving) {
    const f = make(root, "xm:f");
    setText(f, sourceOf(el));
    const sqref = make(root, "xm:sqref");
    setText(sqref, attr(el, "sqref") ?? "");
    const copy = make(root, "x14:dataValidation");
    copy.attrs = el.attrs.filter(([name]) => name !== "sqref");
    copy.children = [make(root, "x14:formula1", {}, [f]), sqref];
    target.children.push(copy);
  }
  list.children = list.children.filter(
    (el) => el.kind !== "element" || !moving.includes(el),
  );
  if (list.children.length === 0)
    root.children = root.children.filter((el) => el !== list);
  sheet
    .section("extLst")
    .children.push(
      make(
        root,
        "ext",
        { uri: "{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}", "xmlns:x14": X14 },
        [target],
      ),
    );
}
