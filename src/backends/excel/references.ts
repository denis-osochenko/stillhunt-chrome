/**
 * Everything in a workbook that points at rows of the tracker tab, rewritten
 * for a RowMove: formulas, formats, dropdowns, links, comments, named ranges,
 * charts, pivot sources (Excel PRD §5 "References"). Fails before anything is
 * saved when one of them cannot be kept right.
 */
import { fold } from "@/tracker/keys";
import { parseBounds, sqrefText } from "./refs";
import { ReferenceMover } from "./reference-mover";
import type { RowMove } from "./row-move";
import type { Workbook } from "./workbook";
import type { Worksheet } from "./worksheet";
import { unescapeXml, type XmlElement } from "./xml";

/** Whether a formula can hold a reference to the tab at all. */
const names = (formula: string, tab: string): boolean =>
  formula.toLowerCase().includes(tab.replace(/'/g, "''").toLowerCase());

/** The same for a whole part (a cheap test before parsing it); some programs write `&#220;` for `Ü`. */
const mentions = (source: string, tab: string): boolean =>
  names(unescapeXml(source), tab);

/** Whether a formula, or a part's raw text, can hold a reference over several tabs (`Jan:Mar!A1`), which need not name the tab. */
const spansTabs = (text: string): boolean => /:[^<]*!/.test(text);

function moveMain(sheet: Worksheet, mover: ReferenceMover): void {
  sheet.expandShared();
  for (const { row, cell } of sheet.cells()) {
    const f = cell.child("f");
    if (f === undefined) continue;
    mover.setFormula(f, true, "a formula", row);
    if (f.attrs.has("ref")) mover.attribute(f, "ref");
  }
  for (const el of sheet.root.elements())
    switch (el.local) {
      case "mergeCells":
        for (const m of el.elements()) mover.attribute(m, "ref");
        break;
      case "conditionalFormatting":
        mover.rule(
          el,
          el.elements("cfRule").flatMap((r) => r.elements("formula")),
          "a colour rule",
        );
        break;
      case "dataValidations":
        for (const v of el.elements("dataValidation"))
          mover.rule(
            v,
            [...v.elements("formula1"), ...v.elements("formula2")],
            "a dropdown",
          );
        break;
      case "hyperlinks":
        mover.links(el);
        break;
      case "protectedRanges":
      case "ignoredErrors":
        for (const r of el.elements())
          if (r.attrs.has("sqref")) mover.rule(r, [], "");
        break;
      case "cellWatches":
        for (const w of el.elements()) mover.attribute(w, "r");
        break;
      case "autoFilter":
      case "sortState":
        mover.frame(el);
        break;
      case "customSheetViews":
        for (const v of el.descendants())
          if (v.local === "autoFilter") mover.frame(v);
        break;
      case "extLst":
        mover.extensions(el);
        break;
    }
}

/** Comment boxes are drawn from an old drawing format that names each comment's row. */
function moveBoxes(vml: string, mover: ReferenceMover): string {
  return vml.replace(
    /<(\w+:)?ClientData[^>]*ObjectType="Note"[\s\S]*?<\/(\w+:)?ClientData>/g,
    (box) => {
      const row = Number(/<(?:\w+:)?Row>\s*(\d+)\s*</.exec(box)?.[1] ?? NaN);
      if (Number.isNaN(row)) return box;
      const to = mover.row(row + 1) - 1;
      return box
        .replace(/(<(?:\w+:)?Row>)\s*\d+\s*</, `$1${to}<`)
        .replace(/(<(?:\w+:)?Anchor>)([^<]*)</, (_, tag: string, a: string) => {
          const n = a.split(",").map((x) => Number(x.trim()));
          for (const i of [2, 6]) n[i] = Math.max(0, (n[i] ?? 0) + to - row);
          return `${tag}${n.join(", ")}<`;
        });
    },
  );
}

/** Links of a tab that are kept as relations. */
async function moveTargets(
  book: Workbook,
  part: string,
  mover: ReferenceMover,
  onMain: boolean,
): Promise<void> {
  const rels = await book.rels(part);
  if (!rels.some((r) => r.type === "hyperlink" && r.target.includes("#")))
    return;
  await book.changeRels(part, (rel) => mover.target(rel, onMain));
}

/** The column formulas of a tab's tables: what a new table row is filled with. */
async function moveTableFormulas(
  book: Workbook,
  part: string,
  mover: ReferenceMover,
  onMain: boolean,
): Promise<void> {
  const table = await book.tree(part);
  let changed = false;
  for (const el of table.descendants())
    if (el.local === "calculatedColumnFormula")
      changed = mover.fixedRows(el, onMain, "a table formula") || changed;
  if (changed) book.touch(part);
}

async function moveRelated(
  book: Workbook,
  sheet: Worksheet,
  mover: ReferenceMover,
): Promise<void> {
  for (const rel of await book.rels(sheet.part)) {
    if (rel.external || !book.has(rel.target)) continue;
    if (rel.type === "comments" || rel.type === "threadedComment") {
      const tree = await book.tree(rel.target);
      for (const c of tree.descendants())
        if (c.local === "comment" || c.local === "threadedComment")
          mover.attribute(c, "ref");
      book.touch(rel.target);
    } else if (rel.type === "vmlDrawing") {
      const before = await book.source(rel.target);
      const after = moveBoxes(before, mover);
      if (after !== before) await book.replace(rel.target, after);
    } else if (rel.type === "table") {
      const table = await book.tree(rel.target);
      mover.frame(table);
      for (const el of table.elements("autoFilter")) mover.frame(el);
      book.touch(rel.target);
      await moveTableFormulas(book, rel.target, mover, true);
    }
  }
  await moveTargets(book, sheet.part, mover, true);
}

async function moveOtherTabs(
  book: Workbook,
  sheet: Worksheet,
  mover: ReferenceMover,
  open: (part: string) => Promise<Worksheet>,
): Promise<void> {
  for (const info of book.sheets) {
    if (info.part === sheet.part) continue;
    await moveTargets(book, info.part, mover, false);
    for (const rel of await book.rels(info.part))
      if (rel.type === "table" && book.has(rel.target))
        await moveTableFormulas(book, rel.target, mover, false);
    const source = await book.source(info.part);
    if (!mentions(source, sheet.name) && !spansTabs(source)) continue;
    const other = await open(info.part);
    let changed = false;
    other.expandShared((f) => names(f, sheet.name) || spansTabs(f));
    for (const { cell } of other.cells()) {
      const f = cell.child("f");
      if (f !== undefined)
        changed = mover.setFormula(f, false, "a formula") || changed;
    }
    for (const el of other.root.elements()) {
      if (el.local === "sheetData") continue;
      const charts = new Set(
        [...el.descendants()]
          .filter(
            (s) => s.local === "sparkline" || s.local === "sparklineGroup",
          )
          .flatMap((s) => s.elements("f")),
      );
      for (const f of el.descendants())
        if (["formula", "formula1", "formula2", "f"].includes(f.local))
          changed =
            (charts.has(f)
              ? mover.setFormula(f, false, "a small chart")
              : mover.foreignRule(
                  f,
                  el.local === "dataValidations"
                    ? "a dropdown"
                    : "a colour rule",
                )) || changed;
        else if (f.local === "hyperlink")
          changed = mover.location(f, false) || changed;
    }
    if (changed) book.touch(info.part);
  }
}

/** Names whose area is a place on the page, not a set of jobs. */
const PLACE_NAMES = ["_xlnm.Print_Area", "_xlnm.Print_Titles"];

async function moveNames(
  book: Workbook,
  sheet: Worksheet,
  mover: ReferenceMover,
): Promise<void> {
  const root = await book.tree(book.main);
  for (const el of root.child("definedNames")?.elements() ?? []) {
    const name = el.get("name") ?? "";
    if (PLACE_NAMES.includes(name)) continue;
    if (name === "_xlnm._FilterDatabase") {
      const filter = sheet.root.child("autoFilter")?.get("ref");
      if (Number(el.get("localSheetId")) !== book.mainSheet().index || !filter)
        continue;
      const text = `'${sheet.name.replace(/'/g, "''")}'!${filter.replace(/([A-Z]+)(\d+)/g, "$$$1$$$2")}`;
      if (el.text().replace(/'/g, "") === text.replace(/'/g, "")) continue;
      el.setText(text);
      book.touch(book.main);
    } else if (
      // A saved filter view (Google Sheets, Excel's custom views).
      name.endsWith(".wvu.FilterData")
        ? mover.placeName(el)
        : mover.fixedRows(el, false, `a named range (${name})`)
    )
      book.touch(book.main);
  }
}

async function moveDrawn(
  book: Workbook,
  sheet: Worksheet,
  mover: ReferenceMover,
): Promise<void> {
  const eachMentioning = async (
    endings: string[],
    fn: (root: XmlElement) => boolean,
  ): Promise<void> => {
    for (const part of await book.partsOfType(...endings))
      if (
        mentions(await book.source(part), sheet.name) &&
        fn(await book.tree(part))
      )
        book.touch(part);
  };
  await eachMentioning(["chart+xml", "chartex+xml"], (root) => {
    let changed = false;
    for (const f of root.descendants())
      if (f.local === "f")
        changed = mover.setFormula(f, false, "a chart") || changed;
    return changed;
  });
  await eachMentioning(["drawing+xml"], (root) => {
    let changed = false;
    for (const el of root.descendants()) {
      const link = el.get("textlink");
      if (!link) continue;
      const after = mover.formula(link, false, "a shape");
      if (after === link) continue;
      el.set("textlink", after);
      changed = true;
    }
    return changed;
  });
  await eachMentioning(["pivotCacheDefinition+xml"], (root) => {
    const source = root.child("cacheSource")?.child("worksheetSource");
    const area = parseBounds(source?.get("ref") ?? "");
    if (area === null || fold(source?.get("sheet")) !== fold(sheet.name))
      return false;
    const after = sqrefText([mover.span(area, "a pivot table")]);
    if (after === source?.get("ref")) return false;
    source?.set("ref", after);
    return true;
  });
}

/** Moves the rows of the tracker tab and everything that points at them. */
export async function moveRows(
  book: Workbook,
  sheet: Worksheet,
  move: RowMove,
  open: (part: string) => Promise<Worksheet>,
): Promise<void> {
  const mover = new ReferenceMover(sheet.name, move, await book.titles());
  moveMain(sheet, mover);
  sheet.moveRows(move);
  await moveRelated(book, sheet, mover);
  await moveNames(book, sheet, mover);
  await moveOtherTabs(book, sheet, mover, open);
  await moveDrawn(book, sheet, mover);
}
