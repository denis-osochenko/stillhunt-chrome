/** .xlsx files built from tracker tables, and read back into them. */
import { newTrackerFile, blankWorkbook } from "@/backends/excel/create";
import { writeTable } from "@/backends/excel/tidy";
import { Workbook } from "@/backends/excel/workbook";
import {
  child,
  children,
  element,
  getAttr,
  textContent,
  textElement,
} from "@/backends/excel/xml";
import { CATEGORIES_TITLE, normalizeHex } from "@/tracker/categories";
import { isOurFormula } from "@/tracker/formulas";
import type { TrackerTables } from "@/tracker/parse";

const TITLES = {
  main: "Tracker",
  statuses: "Statuses",
  settings: "Settings",
  categories: CATEGORIES_TITLE,
} as const;

export interface FileSeed {
  tables: TrackerTables;
  /** "rowIndex:columnIndex" of main-tab cells that hold a formula. */
  formulas?: string[];
  /** Formulas of colour rules on the main tab, ours or the user's, in order. */
  rules?: string[];
}

/** A workbook holding `seed`; category colours become fills. */
export async function workbookFile(seed: FileSeed): Promise<Uint8Array> {
  const book = await blankWorkbook();
  for (const key of ["main", "statuses", "categories", "settings"] as const) {
    const table = seed.tables[key];
    if (table === undefined) continue;
    const sheet = book.sheet(await book.addSheet(TITLES[key]));
    if (key !== "categories") {
      writeTable(sheet, table, []);
      continue;
    }
    table.forEach((row, r) =>
      row.forEach((value, c) => {
        const hex = r > 0 && c === 1 ? normalizeHex(String(value ?? "")) : null;
        if (hex === null) sheet.write(r + 1, c, value);
        else {
          const cell = sheet.ensureCell(r + 1, c);
          sheet.setStyle(cell, book.styles.derive(0, { fill: hex }));
        }
      }),
    );
  }
  for (const key of seed.formulas ?? []) {
    const [r, c] = key.split(":").map(Number) as [number, number];
    const cell = book.sheet(book.main).ensureCell(r + 1, c);
    cell.attrs = cell.attrs.filter(([name]) => name !== "t");
    const value = seed.tables.main[r]?.[c] ?? "";
    cell.attrs.push(["t", "str"]);
    cell.children = [textElement("f", `"x"`), textElement("v", String(value))];
  }
  (seed.rules ?? []).forEach((formula, i) => {
    book
      .sheet(book.main)
      .insert(
        element("conditionalFormatting", { sqref: "A1:H100" }, [
          element("cfRule", { type: "expression", priority: i + 1 }, [
            textElement("formula", formula.replace(/^=(?=AND\()/, "")),
          ]),
        ]),
      );
  });
  return book.save();
}

export const newFile = newTrackerFile;

/** The stored tables; category colours as the hex of their fills. */
export async function tablesOf(bytes: Uint8Array): Promise<TrackerTables> {
  const book = await Workbook.open(bytes);
  const doc = book.document();
  const has = (title: string) => book.side(title) !== undefined;
  return {
    main: doc.tables.main,
    ...(has(TITLES.statuses) ? { statuses: doc.tables.statuses } : {}),
    ...(has(TITLES.settings) ? { settings: doc.tables.settings } : {}),
    ...(has(TITLES.categories) ? { categories: doc.tables.categories } : {}),
  };
}

/** The main tab's colour rule formulas by priority. */
export async function rulesIn(
  bytes: Uint8Array,
): Promise<{ ours: number; user: string[] }> {
  const book = await Workbook.open(bytes);
  const formulas = children(book.sheet(book.main).root, "conditionalFormatting")
    .flatMap((block) => children(block, "cfRule"))
    .sort(
      (a, b) => Number(getAttr(a, "priority")) - Number(getAttr(b, "priority")),
    )
    .map((rule) => {
      const formula = child(rule, "formula");
      const text = formula ? textContent(formula) : "";
      return text.startsWith("AND(") ? `=${text}` : text;
    });
  return {
    ours: formulas.filter(isOurFormula).length,
    user: formulas.filter((f) => !isOurFormula(f)),
  };
}
