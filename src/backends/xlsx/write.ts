/**
 * Writes a tracker document into the file it was read from (excel PRD §5, §9).
 * Each table goes to its tab; rows that moved keep their references; the tracker's
 * colour rules and dropdowns are made what the tables say. Every other part
 * is copied byte for byte. Returns null when no part would change.
 */
import type { TrackerDocument } from "@/backends/ops/table-ops";
import {
  SETTINGS_TITLE,
  STATUSES_TITLE,
} from "@/backends/google-sheets/mapping";
import { CATEGORIES_TITLE } from "@/tracker/categories";
import { mapHeader, STANDARD_COLUMNS } from "@/tracker/columns";
import { fold } from "@/tracker/keys";
import { parseTracker, type TrackerTables } from "@/tracker/parse";
import type { TrackerSchema } from "@/tracker/types";
import { TrackerError } from "@/errors";
import { isBlank } from "./cell-values";
import { expandSharedFormulas } from "./shared-formulas";
import { colLetters, RowMap, shiftFormula, UnsafeRows } from "./refs";
import {
  dropCalcChain,
  openPackage,
  REL_STYLES,
  type Package,
} from "./package";
import {
  addSheet,
  partOfType,
  sheetsOf,
  workbookPart,
  type SheetEntry,
} from "./sheets";
import { formulaSignature, sheetDataOf } from "./sheet-read";
import {
  remapComments,
  remapSheetStructure,
  refuseRulesOn,
  shiftOtherSheet,
} from "./sheet-refs";
import { rewriteRows } from "./sheet-rows";
import { StyleSheet } from "./styles";
import {
  CATEGORY_DROPDOWN,
  currentColourRules,
  desiredColourRules,
  sameColourRules,
  setColourRules,
  setDropdowns,
  statusDropdown,
} from "./ours";
import {
  insertOrdered,
  childElement,
  newElement,
  setAttr,
  type XmlElement,
} from "./xml";
import { WORKSHEET_ORDER } from "./worksheet";
import type { OpenedFile } from "./read";

const WORKBOOK_ORDER = [
  "fileVersion",
  "fileSharing",
  "workbookPr",
  "workbookProtection",
  "bookViews",
  "sheets",
  "functionGroups",
  "externalReferences",
  "definedNames",
  "calcPr",
  "oleSize",
  "customWorkbookViews",
  "pivotCaches",
  "smartTagPr",
  "smartTagTypes",
  "webPublishing",
  "fileRecoveryPr",
  "webPublishObjects",
  "extLst",
];

/** The tabs whose tables are written from the document, by document key. */
const SIDE_TABS: {
  key: "statuses" | "settings" | "categories";
  title: string;
}[] = [
  { key: "statuses", title: STATUSES_TITLE },
  { key: "settings", title: SETTINGS_TITLE },
  { key: "categories", title: CATEGORIES_TITLE },
];

/** Origin of each row of a table of `length` rows, the first `oldLength` of which were read as they are. */
export function identityOrigin(
  length: number,
  oldLength: number,
): (number | null)[] {
  return Array.from({ length }, (_, i) => (i < oldLength ? i : null));
}

/** The schema of the tables, or undefined when they have no Company and Title. */
export function schemaOf(tables: TrackerTables): TrackerSchema | undefined {
  try {
    return parseTracker(tables).schema;
  } catch {
    return undefined;
  }
}

function findSheet(
  sheets: readonly SheetEntry[],
  title: string,
): SheetEntry | undefined {
  return sheets.find((s) => fold(s.name) === fold(title));
}

/** Writes `doc` into the file behind `opened`; `base` is the document as read. `fresh` adds the new tracker's filter. */
export function writeFile(
  opened: OpenedFile,
  base: TrackerDocument,
  doc: TrackerDocument,
  fresh: boolean,
): Uint8Array | null {
  try {
    return writeParts(opened, base, doc, fresh);
  } catch (e) {
    if (e instanceof UnsafeRows)
      throw new TrackerError("FileUnsupported", e.what);
    throw e;
  }
}

function writeParts(
  opened: OpenedFile,
  base: TrackerDocument,
  doc: TrackerDocument,
  fresh: boolean,
): Uint8Array | null {
  const pkg: Package = openPackage(opened.bytes);
  const wbPart = opened.wbPart;
  if (workbookPart(pkg) !== wbPart)
    throw new TrackerError("FileNotExcel", "it isn't a readable Excel file");
  const sheets: SheetEntry[] = sheetsOf(pkg, wbPart);
  const main = sheets.find((s) => s.part === opened.mainPart);
  if (main === undefined)
    throw new TrackerError("FileNotExcel", "it isn't a readable Excel file");
  const stylesPart = partOfType(pkg, wbPart, REL_STYLES);
  const stylesDoc = stylesPart === undefined ? undefined : pkg.xml(stylesPart);
  if (stylesDoc === undefined)
    throw new TrackerError("FileNotExcel", "it isn't a readable Excel file");
  const styles = new StyleSheet(stylesDoc);
  const formulasBefore = formulasOf(pkg, sheets);

  // Side tabs: each table written into its tab, a missing tab added first.
  const tabs = [...sheets];
  for (const { key, title } of SIDE_TABS) {
    const table = doc.tables[key];
    let entry = findSheet(tabs, title);
    if (entry === undefined) {
      if (table.every((r) => r.every(isBlank))) continue;
      const added = addSheet(pkg, wbPart, title);
      pkg.putXml(added.entry.part, added.doc);
      entry = added.entry;
      tabs.push(entry);
    }
    const data = sheetDataOf(sheetRoot(pkg, entry));
    if (data === undefined)
      throw new TrackerError("FileNotExcel", "it isn't a readable Excel file");
    const baseTable = base.tables[key];
    rewriteRows(
      data,
      {
        base: baseTable,
        next: table,
        origin: identityOrigin(table.length, baseTable.length),
        headerRow: true,
        ...(key === "categories" ? { fillCol: 1 } : {}),
      },
      styles,
    );
  }

  // The tracker tab: rows as the origin says, with its references followed when rows moved.
  const oldCount = base.tables.main.length;
  const origin = doc.origin ?? identityOrigin(doc.tables.main.length, oldCount);
  const map = RowMap.fromOrigin(origin, oldCount);
  const moved = map.moved;
  const mainRoot = sheetRoot(pkg, main);
  const mainData = sheetDataOf(mainRoot);
  if (mainData === undefined)
    throw new TrackerError("FileNotExcel", "it isn't a readable Excel file");
  const mainName = main.name;
  if (moved) expandSharedFormulas(mainData);
  const dateCols = new Set<number>();
  const { columns } = mapHeader(doc.tables.main[0] ?? []);
  for (const name of ["Added on", "Updated on"] as const) {
    const c = columns[name];
    if (c !== undefined) dateCols.add(c);
  }
  rewriteRows(
    mainData,
    {
      base: base.tables.main,
      next: doc.tables.main,
      origin,
      dateCols,
      headerRow: true,
      ...(moved
        ? { shiftFormula: (t: string) => shiftFormula(t, mainName, true, map) }
        : {}),
    },
    styles,
  );
  if (moved) {
    remapSheetStructure(mainRoot, map, mainName);
    remapComments(pkg, main.part, map);
  }
  if (moved) {
    for (const s of tabs) {
      if (s.part === main.part) continue;
      const root = sheetRoot(pkg, s);
      refuseRulesOn(root, mainName);
      shiftOtherSheet(root, map, mainName);
    }
  }

  // The tracker's rules: colour rules on the tracker tab, dropdowns on it and on Statuses.
  const schema = schemaOf(doc.tables);
  if (schema !== undefined && schema.columns.Status !== undefined) {
    const statusCol = schema.columns.Status;
    const wanted = desiredColourRules(
      schema.labels,
      schema.categories,
      statusCol,
      doc.tables.main[0] ?? [],
    );
    if (!sameColourRules(currentColourRules(mainRoot, styles), wanted))
      setColourRules(mainRoot, wanted, styles);
    if (schema.statusMode === "single")
      setDropdowns(mainRoot, [statusDropdown(statusCol)]);
  }
  const statusesEntry = findSheet(tabs, STATUSES_TITLE);
  if (
    statusesEntry !== undefined &&
    findSheet(tabs, CATEGORIES_TITLE) !== undefined
  ) {
    setDropdowns(sheetRoot(pkg, statusesEntry), [CATEGORY_DROPDOWN]);
  }

  if (fresh) {
    const last = Math.max(1, doc.tables.main.length);
    const ref = `A1:${colLetters(STANDARD_COLUMNS.length - 1)}${last}`;
    insertOrdered(mainRoot, newElement("autoFilter", { ref }), WORKSHEET_ORDER);
  }

  // A formula that moved, changed or went makes the calculation chain stale: Excel rebuilds it.
  const formulasAfter = formulasOf(pkg, tabs);
  if (
    [...formulasAfter].some(
      ([part, sig]) => (formulasBefore.get(part) ?? "") !== sig,
    )
  )
    dropCalcChain(pkg, wbPart);

  // Only a write that happens anyway asks Excel to recalculate on opening (excel PRD §5): a file whose only
  // difference is the flag is not written.
  if (!pkg.changed()) return null;
  const wb = pkg.xml(wbPart);
  if (wb === undefined)
    throw new TrackerError("FileNotExcel", "it isn't a readable Excel file");
  const calc = childElement(wb.root, "calcPr");
  if (calc !== undefined) setAttr(calc, "fullCalcOnLoad", "1");
  else
    insertOrdered(
      wb.root,
      newElement("calcPr", { fullCalcOnLoad: "1" }),
      WORKBOOK_ORDER,
    );
  return pkg.build();
}

/** The formula signature of each sheet, by part (see formulaSignature). */
function formulasOf(
  pkg: Package,
  entries: readonly SheetEntry[],
): Map<string, string> {
  return new Map(
    entries.map((e) => [e.part, formulaSignature(sheetRoot(pkg, e))]),
  );
}

/** The worksheet element of a sheet, parsed (for writing). */
function sheetRoot(pkg: Package, entry: SheetEntry): XmlElement {
  const doc = pkg.xml(entry.part);
  if (doc === undefined)
    throw new TrackerError("FileNotExcel", "it isn't a readable Excel file");
  return doc.root;
}
