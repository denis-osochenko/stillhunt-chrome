/** Whether a file can be saved without losing or breaking anything (excel LLD §6.4). */
import { parseRef } from "./cells";
import { holders, mapFormula, sameName, type Problem } from "./move-parts";
import { relKind, type Rel } from "./package";
import { classifyArea, type RowSpan } from "./row-map";
import type { SheetRef, Workbook } from "./workbook";
import { attr, child, elements, walk, type XmlElement } from "./xml";

/** Main-tab elements that are kept untouched or moved with the rows. */
const KNOWN_ELEMENTS = new Set([
  "sheetPr",
  "dimension",
  "sheetViews",
  "sheetFormatPr",
  "cols",
  "sheetData",
  "sheetCalcPr",
  "sheetProtection",
  "protectedRanges",
  "autoFilter",
  "sortState",
  "mergeCells",
  "phoneticPr",
  "conditionalFormatting",
  "dataValidations",
  "hyperlinks",
  "printOptions",
  "pageMargins",
  "pageSetup",
  "headerFooter",
  "rowBreaks",
  "colBreaks",
  "customProperties",
  "cellWatches",
  "ignoredErrors",
  "drawing",
  "legacyDrawing",
  "legacyDrawingHF",
  "drawingHF",
  "picture",
  "tableParts",
  "extLst",
]);

const REFUSED_ELEMENTS: Record<string, string> = {
  customSheetViews: "custom views",
  scenarios: "what-if scenarios",
  dataConsolidate: "a data consolidation",
  oleObjects: "embedded objects",
  controls: "form controls",
  webPublishItems: "web publishing settings",
};

/** Extension lists of the main tab that the move knows how to keep. */
const KNOWN_EXTENSIONS = new Set([
  "conditionalFormattings",
  "dataValidations",
  "sparklineGroups",
  "ignoredErrors",
  "protectedRanges",
]);

/** Parts whose references are either handled or cannot point into this file. */
const KNOWN_PARTS =
  /(sheet\.main|worksheet|chartsheet|styles|theme|themeOverride|sharedStrings|calcChain|comments|drawing|vmlDrawing|drawingml\.chart|chartex|chartstyle|chartcolorstyle|chartshapes|table|pivotTable|pivotCacheDefinition|pivotCacheRecords|core-properties|extended-properties|custom-properties|relationships|threadedcomments|person|externalLink|queryTable|connections|sheetMetadata|slicer|slicerCache|timeline|timelineCache)\+xml$/i;

const STRICT = "http://purl.oclc.org/ooxml/";

export function rangeRows(ref: string): RowSpan | null {
  const [a = "", b] = ref.split(":");
  const from = parseRef(a)?.row;
  const to = b === undefined ? from : parseRef(b)?.row;
  return from === undefined || to === undefined ? null : { from, to };
}

function workbookProblem(wb: Workbook): string | null {
  const names = wb.pkg.names();
  if (names.some((n) => n.startsWith("_xmlsignatures/")))
    return "a digital signature";
  if (
    names.some(
      (n) =>
        /vbaProject\.bin$/i.test(n) ||
        /macroEnabled|vbaProject/i.test(wb.pkg.contentType(n) ?? ""),
    )
  )
    return "macros";
  if (wb.root.ns.startsWith(STRICT)) return "the Strict Open XML format";
  if (
    wb.sheets.some((s) => s.kind === "macrosheet" || s.kind === "dialogsheet")
  )
    return "a macro or dialog sheet";
  return null;
}

function extensionProblem(list: XmlElement): string | null {
  for (const ext of elements(list))
    for (const content of elements(ext)) {
      if (KNOWN_EXTENSIONS.has(content.local)) continue;
      for (const el of [content, ...walk(content)])
        if (
          el.local === "f" ||
          el.local === "sqref" ||
          el.attrs.some((a) => a.name === "ref" || a.name === "sqref")
        )
          return content.local;
    }
  return null;
}

function elementProblem(root: XmlElement, tab: string): string | null {
  const unknown = (name: string): string => `a “${name}” part on the ${tab}`;
  for (const el of elements(root)) {
    // Alternate content may wrap the very things refused by name.
    const inside = [el, ...(el.local === "AlternateContent" ? walk(el) : [])];
    const refused = inside.find((e) => REFUSED_ELEMENTS[e.local]);
    if (refused) return REFUSED_ELEMENTS[refused.local] as string;
    if (!KNOWN_ELEMENTS.has(el.local)) return unknown(el.local);
    if (el.local === "extLst") {
      const name = extensionProblem(el);
      if (name) return unknown(name);
    }
  }
  return null;
}

function tableProblem(wb: Workbook, rel: Rel, jobEnd: number): string | null {
  const root = wb.pkg.xml(rel.target).root;
  const name = attr(root, "displayName") ?? attr(root, "name") ?? "";
  if (
    attr(root, "tableType") === "queryTable" ||
    wb.pkg.rels(rel.target).some((r) => relKind(r.type) === "queryTable")
  )
    return "a data connection";
  if (Number(attr(root, "totalsRowCount") ?? 0) > 0)
    return `the table ${name} with a totals row`;
  const rows = rangeRows(attr(root, "ref") ?? "");
  if (rows?.from !== 1 || classifyArea(rows, jobEnd) !== "covering")
    return `the table ${name} that covers only some of the job rows`;
  return null;
}

/** Merged cells and array formulas that hold several job rows together. */
function cellsProblem(
  wb: Workbook,
  sheet: SheetRef,
  jobEnd: number,
): string | null {
  const together = (rows: RowSpan | null): boolean =>
    rows !== null &&
    rows.from !== rows.to &&
    rows.to > 1 &&
    rows.from <= jobEnd;
  const worksheet = wb.worksheet(sheet);
  for (const merge of elements(
    child(worksheet.root, "mergeCells") ?? worksheet.root,
    "mergeCell",
  )) {
    const ref = attr(merge, "ref") ?? "";
    if (together(rangeRows(ref)))
      return `cells merged across job rows (${ref})`;
  }
  for (const { cells } of worksheet.rows.values())
    for (const c of cells.values()) {
      const f = child(c, "f");
      if (
        f &&
        attr(f, "t") === "array" &&
        together(rangeRows(attr(f, "ref") ?? ""))
      )
        return "an array formula over several job rows";
    }
  return null;
}

function hasDataTable(wb: Workbook): boolean {
  return wb.sheets.some(
    (s) =>
      s.kind === "worksheet" &&
      /<(?:\w+:)?f\s[^>]*t=["']dataTable["']/.test(wb.pkg.text(s.path)),
  );
}

function mainProblem(
  wb: Workbook,
  sheet: SheetRef,
  jobEnd: number,
): string | null {
  const tab = `“${sheet.name}” tab`;
  const element = elementProblem(wb.worksheet(sheet).root, tab);
  if (element) return element;
  for (const rel of wb.pkg.rels(sheet.path)) {
    const kind = relKind(rel.type);
    if (kind === "queryTable") return "a data connection";
    if (kind === "pivotTable") return `a pivot table on the ${tab}`;
    if (kind === "table") {
      const problem = tableProblem(wb, rel, jobEnd);
      if (problem) return problem;
    }
  }
  return cellsProblem(wb, sheet, jobEnd);
}

const WHY: Record<Problem, (main: string) => string> = {
  partial: () => "that covers only some of the job rows",
  span: (main) => `that spans several tabs including “${main}”`,
  dynamic: (main) => `with a computed range over the “${main}” tab`,
  relative: (main) => `with relative references to the “${main}” tab`,
};

function referenceProblem(
  wb: Workbook,
  main: string,
  jobEnd: number,
): string | null {
  const ctx = {
    main,
    sheets: wb.sheets.map((s) => s.name),
    map: { inserted: false, order: null, jobEnd },
  };
  for (const holder of holders(wb, main)) {
    const result = mapFormula(holder.text, holder, ctx);
    if (
      "problem" in result &&
      !(holder.lenient && result.problem === "partial")
    )
      return `${holder.subject} ${WHY[result.problem](main)}`;
  }
  return null;
}

/** A part nobody here understands must not point at the moved tab. */
function unknownPartProblem(wb: Workbook, main: string): string | null {
  const name = main.toLowerCase();
  const quoted = name.replace(/'/g, "''");
  for (const path of wb.pkg.names()) {
    if (!/\.(xml|vml)$/i.test(path) || path === "[Content_Types].xml") continue;
    if (KNOWN_PARTS.test(wb.pkg.contentType(path) ?? "")) continue;
    const text = wb.pkg
      .text(path)
      .toLowerCase()
      .replace(/&apos;|&#39;/g, "'");
    if (text.includes(`${name}!`) || text.includes(`'${quoted}'!`))
      return `content that refers to the “${main}” tab`;
  }
  return null;
}

/** What the file holds that a save could not keep safely, as a phrase; null when nothing. */
export async function checkCompatible(
  wb: Workbook,
  main: string,
  jobEnd: number,
): Promise<string | null> {
  const whole = workbookProblem(wb);
  if (whole) return whole;
  const sheet = wb.sheets.find((s) => sameName(s.name, main));
  if (sheet?.kind !== "worksheet") return "no worksheet for the jobs";
  return (
    mainProblem(wb, sheet, jobEnd) ??
    (hasDataTable(wb) ? "a data table" : null) ??
    referenceProblem(wb, main, jobEnd) ??
    unknownPartProblem(wb, main)
  );
}
