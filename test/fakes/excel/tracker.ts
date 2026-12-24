/** A tracker `.xlsx` built from stored tables, and reading one back. */
import { readDocument } from "@/backends/excel/tables";
import { isOurFormula } from "@/tracker/formulas";
import type { Cell, TrackerTables } from "@/tracker/parse";
import { openWorkbook } from "@/xlsx/workbook";
import { attr, child, elements, textOf, walk } from "@/xlsx/xml";
import {
  buildPackage,
  esc,
  MINIMAL_STYLES,
  type CellSpec,
  type SheetSpec,
} from "./workbook";

export interface TrackerFileOptions {
  /** "rowIndex:columnIndex" (0-based) of main-tab cells stored as formulas. */
  formulas?: string[];
  /** Formulas of colour rules on the main tab, in priority order. */
  rules?: string[];
  /** Elements after the main tab's `sheetData`, before its rules. */
  after?: string;
  /** The main tab's relationships, for what `after` refers to. */
  rels?: SheetSpec["rels"];
  mainName?: string;
}

const spec = (c: Cell | undefined): CellSpec =>
  c === undefined || c === "" ? null : (c as string | number | boolean);

function mainSheet(table: Cell[][], options: TrackerFileOptions): SheetSpec {
  const formulas = new Set(options.formulas ?? []);
  const rows = table.map((row, r) =>
    row.map((c, i) =>
      formulas.has(`${r}:${i}`) ? { f: '"x"&""', v: String(c ?? "") } : spec(c),
    ),
  );
  const rules = (options.rules ?? [])
    .map(
      (formula, i) =>
        `<conditionalFormatting sqref="A1:I1048576"><cfRule type="expression" priority="${i + 1}"><formula>${esc(formula)}</formula></cfRule></conditionalFormatting>`,
    )
    .join("");
  return {
    name: options.mainName ?? "Tracker",
    rows,
    after: (options.after ?? "") + rules,
    ...(options.rels ? { rels: options.rels } : {}),
  };
}

export async function trackerBytes(
  tables: TrackerTables,
  options: TrackerFileOptions = {},
): Promise<Uint8Array> {
  const sides = [
    ["Statuses", tables.statuses],
    ["Categories", tables.categories],
    ["Settings", tables.settings],
  ] as const;
  const bytes = await buildPackage({
    sheets: [
      mainSheet(tables.main, options),
      ...sides.flatMap(([name, table]) =>
        table ? [{ name, rows: table.map((r) => r.map(spec)) }] : [],
      ),
    ],
    styles: MINIMAL_STYLES,
  });
  // A category's colour is its cell's fill, so the hex text becomes one.
  const wb = await openWorkbook(bytes);
  const ref = wb.sheets.find((s) => s.name === "Categories");
  if (ref && tables.categories) {
    const sheet = wb.worksheet(ref);
    tables.categories.forEach((row, r) => {
      const color = String(row[1] ?? "");
      if (r === 0 || !/^#[0-9A-F]{6}$/i.test(color)) return;
      sheet.setStyle(
        r + 1,
        1,
        wb.styles.withFill(sheet.style(r + 1, 1), color),
      );
      sheet.setValue(r + 1, 1, "");
    });
  }
  return wb.save();
}

export async function storedTables(bytes: Uint8Array): Promise<TrackerTables> {
  return readDocument(await openWorkbook(bytes)).doc.tables;
}

/** The main tab's colour rules: how many are ours, and the others' formulas. */
export async function storedRules(
  bytes: Uint8Array,
): Promise<{ ours: number; user: string[] }> {
  const wb = await openWorkbook(bytes);
  const { main } = readDocument(wb);
  const rules = [...walk(wb.worksheet(main).root)]
    .filter((el) => el.local === "conditionalFormatting")
    .flatMap((el) => elements(el, "cfRule"))
    .sort((a, b) => Number(attr(a, "priority")) - Number(attr(b, "priority")))
    .map((r) => textOf(child(r, "formula")));
  return {
    ours: rules.filter(isOurFormula).length,
    user: rules.filter((r) => !isOurFormula(r)),
  };
}
