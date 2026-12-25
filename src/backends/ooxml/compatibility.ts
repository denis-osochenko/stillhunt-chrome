// The files that are refused because a save could not keep them (excel LLD §5).
import { parseArea } from "./a1";
import { unknownContent } from "@/errors";
import { checkReferences, RANK, type Refusal } from "./references";
import { WORKSHEET_ORDER } from "./sheet-parts";
import type { Workbook } from "./workbook";
import { attr, descendants, elements, localName } from "./xml";

const EXTENSIONS = new Set([
  "conditionalFormattings",
  "dataValidations",
  "sparklineGroups",
  "slicerList",
  "ignoredErrors",
  "protectedRanges",
]);
/** The relationships a worksheet may have. */
const SHEET_PARTS = new Set([
  "hyperlink",
  "comments",
  "vmlDrawing",
  "drawing",
  "table",
  "pivotTable",
  "threadedComment",
  "printerSettings",
  "customProperty",
  "image",
  "slicer",
  "control",
  "ctrlProp",
  "oleObject",
  "package",
]);
/** Relationship types of parts that are read here or cannot point at a row. */
const KNOWN_PARTS = new Set([
  ...SHEET_PARTS,
  "officeDocument",
  "worksheet",
  "chartsheet",
  "styles",
  "theme",
  "sharedStrings",
  "calcChain",
  "chart",
  "chartEx",
  "chartStyle",
  "chartColorStyle",
  "chartUserShapes",
  "pivotCacheDefinition",
  "pivotCacheRecords",
  "externalLink",
  "externalLinkPath",
  "person",
  "extended-properties",
  "core-properties",
  "custom-properties",
  "thumbnail",
  "customXml",
  "customXmlProps",
  "sheetMetadata",
  "vbaProject",
]);

/** True when rows `first` to `last` are more than one and take in a job. */
const acrossJobs = (ref: string, last: number): boolean => {
  const [a, b] = parseArea(ref).rows;
  return b > a && a <= last && b >= 2;
};

function mainTab(wb: Workbook, main: string, last: number): Refusal[] {
  const out: Refusal[] = [];
  const add = (rank: keyof typeof RANK, words: string) =>
    out.push({ rank: RANK[rank], words });
  const unknown = (what: string) => add("unknown", unknownContent(what));
  const sheet = wb.sheet(main);
  const { root } = sheet;

  for (const merge of descendants(root, "mergeCell"))
    if (acrossJobs(attr(merge, "ref") ?? "A1", last))
      add("merge", "merged cells across several job rows");
  for (const row of sheet.rowNumbers())
    for (const col of sheet.cells(row).keys()) {
      const f = sheet.formulaElement(row, col);
      const type = f && attr(f, "t");
      if (f && type === "array" && acrossJobs(attr(f, "ref") ?? "A1", last))
        add("array", "an array formula across several job rows");
      if (type === "dataTable") add("dataTable", "a what-if data table");
    }

  for (const e of elements(root)) {
    const name = localName(e.name);
    if (name === "scenarios") add("scenarios", "saved scenarios");
    else if (name === "controls" || name === "oleObjects")
      add("controls", "form controls or embedded objects");
    else if (name === "AlternateContent") {
      if (
        descendants(e, "controls").length + descendants(e, "oleObjects").length
      )
        add("controls", "form controls or embedded objects");
      else unknown(e.name);
    } else if (!WORKSHEET_ORDER.includes(name)) unknown(e.name);
    else if (name === "extLst")
      for (const ext of elements(e, "ext"))
        for (const inner of elements(ext))
          if (!EXTENSIONS.has(localName(inner.name))) unknown(inner.name);
  }

  const tab = wb.tab(main);
  for (const rel of tab ? wb.pkg.relationships(tab.part) : [])
    if (!SHEET_PARTS.has(rel.type)) unknown(rel.target);
  return out;
}

/** Parts of a kind we don't know are fine unless they name the main tab. */
function strangeParts(wb: Workbook, main: string): Refusal[] {
  const escaped = main.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const names = new RegExp(
    `(?:\\b${escaped}|(?:'|&apos;)${escaped}(?:'|&apos;))!|sheet(?:Name)?="${escaped}"`,
    "i",
  );
  const { pkg } = wb;
  const out: Refusal[] = [];
  for (const source of ["", ...pkg.names()])
    for (const rel of pkg.relationships(source)) {
      if (rel.external || KNOWN_PARTS.has(rel.type)) continue;
      if (!pkg.has(rel.target) || !/\.(xml|vml)$/i.test(rel.target)) continue;
      if (names.test(pkg.text(rel.target)))
        out.push({
          rank: RANK.unknown,
          words: unknownContent(rel.target),
        });
    }
  return out;
}

function wholeBook(wb: Workbook): Refusal[] {
  const out: Refusal[] = [];
  const names = wb.pkg.names();
  const found = (test: RegExp) => names.some((n) => test.test(n));
  if (found(/(^|\/)vbaProject\.bin$/i))
    out.push({ rank: RANK.macros, words: "macros" });
  if (found(/^_xmlsignatures\//i))
    out.push({ rank: RANK.signature, words: "a digital signature" });
  if (found(/^xl\/revisions\//i))
    out.push({ rank: RANK.revisions, words: "change tracking" });
  return out;
}

/**
 * What the file holds that can't be kept, as the words after "contains"; null
 * when it can be saved. `last` is the last job row of the main tab.
 */
export function unsupported(
  wb: Workbook,
  main: string,
  last: number,
): string | null {
  const all = [
    ...checkReferences(wb, main, Math.max(1, last)),
    ...mainTab(wb, main, last),
    ...strangeParts(wb, main),
    ...wholeBook(wb),
  ];
  all.sort((a, b) => a.rank - b.rank);
  return all[0]?.words ?? null;
}
