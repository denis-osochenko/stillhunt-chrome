/** Opens an .xlsx as a tracker document: the tracker's tabs, its formulas and its colour rules. */
import type { TrackerDocument } from "@/backends/ops/table-ops";
import { TrackerError } from "@/errors";
import { ruleSpecs } from "@/tracker/colors";
import { mapHeader } from "@/tracker/columns";
import { columnLetter, isOurFormula, ruleFormula } from "@/tracker/formulas";
import { fold } from "@/tracker/keys";
import { parseTracker, type Cell, type TrackerTables } from "@/tracker/parse";
import type { TrackerSchema } from "@/tracker/types";
import {
  cellPosition,
  fromFileValue,
  shownText,
  sharedStrings,
} from "./cell-values";
import { themePalette } from "./palette";
import { StyleSheet } from "./styles";
import { checkSheetXml, checkSupported, refuseCfb } from "./unsupported";
import {
  openPackage,
  REL_SHARED_STRINGS,
  REL_STYLES,
  REL_THEME,
  type Package,
} from "./package";
import {
  notExcel,
  partOfType,
  sheetsOf,
  workbookPart,
  type SheetEntry,
} from "./sheets";
import { readSheet, sheetDataOf, type SheetGrid } from "./sheet-read";
import {
  attr,
  childElement,
  elementChildren,
  textOf,
  type XmlDoc,
  type XmlElement,
} from "./xml";

export interface OpenedFile {
  /** The bytes as read. */
  bytes: Uint8Array;
  wbPart: string;
  mainPart: string;
  mainName: string;
  /** The document read from the file. */
  doc: TrackerDocument;
}

type Rules = TrackerDocument["rules"];

function cfRules(cf: XmlElement): XmlElement[] {
  return elementChildren(cf, "cfRule");
}

function ruleFormulaText(rule: XmlElement): string {
  const f = childElement(rule, "formula");
  return f === undefined ? "" : textOf(f);
}

/** The tables parsed as the tracker reads them, or undefined when the tab has no Company and Title. */
function schemaOf(tables: TrackerTables): TrackerSchema | undefined {
  try {
    return parseTracker(tables).schema;
  } catch {
    return undefined;
  }
}

/** The tracker's colour rules are recognised by their formula; the user's own rules are kept as text. */
function readRules(
  sheet: XmlElement,
  styles: StyleSheet,
  tables: TrackerTables,
): Rules {
  const schema = schemaOf(tables);
  const specs =
    schema === undefined ? [] : ruleSpecs(schema.labels, schema.categories);
  const statusCol = schema?.columns.Status;
  const letter = statusCol === undefined ? undefined : columnLetter(statusCol);
  const rules: Rules = [];
  for (const cf of elementChildren(sheet, "conditionalFormatting")) {
    for (const rule of cfRules(cf)) {
      const formula = ruleFormulaText(rule);
      if (attr(rule, "type") === "expression" && isOurFormula(formula)) {
        const color = styles.dxfHex(Number(attr(rule, "dxfId") ?? -1)) ?? "";
        const spec =
          letter === undefined
            ? undefined
            : specs.find(
                (s) =>
                  ruleFormula(s, letter) === formula &&
                  s.color.slice(1).toUpperCase() === color,
              );
        rules.push({
          ours: true,
          spec: spec ?? {
            kind: "category",
            category: "",
            labels: [],
            color: `#${color}`,
          },
        });
      } else {
        rules.push({
          ours: false,
          spec: `${attr(cf, "sqref") ?? ""}: ${attr(rule, "type") ?? ""} ${formula}`.trim(),
        });
      }
    }
  }
  return rules;
}

/**
 * The Categories tab with column B replaced by each category's fill colour (the Google Sheets rule: the
 * fill is the colour, the cell text is ignored). White or no fill is "".
 */
function categoryRows(
  doc: XmlDoc,
  grid: SheetGrid,
  styles: StyleSheet,
): Cell[][] {
  const fills = new Map<number, string>();
  const data = sheetDataOf(doc.root);
  if (data !== undefined) {
    for (const row of elementChildren(data, "row")) {
      for (const cell of elementChildren(row, "c")) {
        const pos = cellPosition(cell);
        if (pos === undefined || pos.col !== 1) continue;
        const hex = styles.fillHex(Number(attr(cell, "s") ?? 0));
        if (hex !== undefined && hex.toUpperCase() !== "#FFFFFF")
          fills.set(pos.row, hex.toUpperCase());
      }
    }
  }
  return grid.rows.map((row, r) => {
    if (r === 0) return [...row];
    const out: Cell[] = [...row];
    while (out.length < 2) out.push("");
    out[1] = fills.get(r + 1) ?? "";
    while (out.length > 0 && out[out.length - 1] === "") out.pop();
    return out;
  });
}

/** Dates are serial numbers in the file and LocalDate strings in the document (the date columns only). */
function documentRows(rows: Cell[][]): Cell[][] {
  const header = rows[0] ?? [];
  const { columns } = mapHeader(header);
  const dateCols = new Set<number>();
  for (const name of ["Added on", "Updated on"] as const) {
    const c = columns[name];
    if (c !== undefined) dateCols.add(c);
  }
  return rows.map((row) =>
    row.map((v, c) => fromFileValue(v, dateCols.has(c))),
  );
}

/** Opens the bytes of an .xlsx. Refusals are TrackerErrors (FileEncrypted, FileNotExcel, FileUnsupported). */
export function openFile(bytes: Uint8Array): OpenedFile {
  refuseCfb(bytes);
  try {
    return openParts(bytes);
  } catch (e) {
    if (e instanceof TrackerError) throw e;
    throw notExcel();
  }
}

function openParts(bytes: Uint8Array): OpenedFile {
  const pkg: Package = openPackage(bytes);
  const wbPart = workbookPart(pkg);
  const sheets: SheetEntry[] = sheetsOf(pkg, wbPart);
  const stylesPart = partOfType(pkg, wbPart, REL_STYLES);
  const stylesDoc = stylesPart === undefined ? undefined : pkg.xml(stylesPart);
  if (stylesDoc === undefined) throw notExcel();
  const themePart = partOfType(pkg, wbPart, REL_THEME);
  const styles = new StyleSheet(
    stylesDoc,
    themePalette(themePart === undefined ? undefined : pkg.xml(themePart)),
  );
  const sstPart = partOfType(pkg, wbPart, REL_SHARED_STRINGS);
  const sst = sharedStrings(
    sstPart === undefined ? undefined : pkg.xml(sstPart),
  );
  const docs: XmlDoc[] = sheets.map((s) => {
    const d = pkg.xml(s.part);
    if (d === undefined) throw notExcel();
    return d;
  });
  for (const d of docs) checkSheetXml(d.root);
  const grids = docs.map((d) => readSheet(d, sst));
  const found = sheets.findIndex((_s, i) => {
    const cols = mapHeader(grids[i]?.rows[0] ?? []).columns;
    return cols.Company !== undefined && cols.Title !== undefined;
  });
  const mainIndex = found === -1 ? 0 : found;
  const main = sheets[mainIndex] as SheetEntry;
  checkSupported(pkg, wbPart, main);
  const tab = (title: string): number =>
    sheets.findIndex((s) => fold(s.name) === fold(title));
  const tables = {
    main: documentRows(grids[mainIndex]?.rows ?? []),
    statuses: [] as Cell[][],
    settings: [] as Cell[][],
    categories: [] as Cell[][],
  };
  const statusesAt = tab("Statuses");
  if (statusesAt !== -1) tables.statuses = grids[statusesAt]?.rows ?? [];
  const settingsAt = tab("Settings");
  if (settingsAt !== -1) tables.settings = grids[settingsAt]?.rows ?? [];
  const categoriesAt = tab("Categories");
  if (categoriesAt !== -1) {
    tables.categories = categoryRows(
      docs[categoriesAt] as XmlDoc,
      grids[categoriesAt] as SheetGrid,
      styles,
    );
  }
  const mainGrid = grids[mainIndex] as SheetGrid;
  const doc: TrackerDocument = {
    tables,
    rules: readRules((docs[mainIndex] as XmlDoc).root, styles, tables),
    origin: tables.main.map((_row, i) => i),
  };
  if (mainGrid.formulas.size > 0) doc.formulas = mainGrid.formulas;
  const shown = new Map<string, string>();
  for (const [key, n] of mainGrid.numbers)
    shown.set(key, shownText(n.value, styles.isDateStyle(n.style)));
  if (shown.size > 0) doc.typed = shown;
  return {
    bytes: bytes.slice(),
    wbPart,
    mainPart: main.part,
    mainName: main.name,
    doc,
  };
}
