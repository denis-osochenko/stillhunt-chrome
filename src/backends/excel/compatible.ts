/** What on the tracker tab a sort would tear apart; a file that has it is not used (Excel PRD §4.4, §5). */
import { fold } from "@/tracker/keys";
import { cannotKeep } from "./problems";
import { mapRefs, parseBounds } from "./refs";
import { RowMove } from "./row-move";
import type { Workbook } from "./workbook";
import type { Worksheet } from "./worksheet";

/** `last` is the last row that holds a job, `titles` those of the side tabs. Throws the reason. */
export async function checkCompatible(
  book: Workbook,
  sheet: Worksheet,
  last: number,
  titles: readonly string[],
): Promise<void> {
  for (const title of titles) {
    // A chart sheet, or the tracker tab itself: ours cannot be added beside it.
    const tab = book.sheet(title);
    if (
      (tab === undefined || tab.part === sheet.part) &&
      (await book.hasTitle(title))
    )
      throw cannotKeep(`something else in a tab named “${title}”`);
  }
  const rows = new RowMove(last, null, false);
  /** Whether an area spans several rows and one of them is a job's. */
  const tears = (ref: string | undefined): boolean => {
    const b = parseBounds(ref ?? "");
    return b !== null && b.top !== b.bottom && b.bottom >= 2 && b.top <= last;
  };
  const { root } = sheet;
  if (
    root
      .child("mergeCells")
      ?.elements()
      .some((m) => tears(m.get("ref")))
  )
    throw cannotKeep("cells merged across rows on the tracker tab");
  if (root.child("scenarios") !== undefined)
    throw cannotKeep("a what-if scenario on the tracker tab");
  for (const { cell } of sheet.cells()) {
    const f = cell.child("f");
    const kind = f?.attrs.get("t");
    if (kind === "dataTable")
      throw cannotKeep("a what-if data table on the tracker tab");
    if (kind === "array" && tears(f?.get("ref")))
      throw cannotKeep("a formula that fills several rows of the tracker tab");
  }
  for (const rel of await book.rels(sheet.part)) {
    if (rel.type === "pivotTable")
      throw cannotKeep("a pivot table on the tracker tab");
    if (rel.type === "tableSingleCells")
      throw cannotKeep("cells mapped to XML on the tracker tab");
    if (rel.type === "table") {
      const table = await book.tree(rel.target);
      const area = parseBounds(table.get("ref") ?? "");
      if (Number(table.get("totalsRowCount") ?? 0) > 0)
        throw cannotKeep("a table with a totals row on the tracker tab");
      if (
        area === null ||
        table.get("headerRowCount") === "0" ||
        area.top !== 1 ||
        rows.partial(area.top, area.bottom)
      )
        throw cannotKeep("a table that covers only some of the jobs");
    }
  }
  await checkControls(book, sheet);
}

/** Form controls (check boxes, spinners) keep the address of their cell in their own part. */
async function checkControls(book: Workbook, sheet: Worksheet): Promise<void> {
  const own = new Set(
    (await book.rels(sheet.part))
      .filter((r) => r.type === "ctrlProp")
      .map((r) => r.target),
  );
  for (const part of await book.partsOfType("controlproperties+xml")) {
    const root = await book.tree(part);
    for (const name of ["fmlaLink", "fmlaRange", "fmlaGroup", "fmlaTxbx"])
      mapRefs(root.get(name) ?? "", (ref) => {
        const here =
          ref.sheet === undefined
            ? own.has(part)
            : fold(ref.sheet) === fold(sheet.name);
        if (here && ref.kind !== "columns" && (ref.to ?? ref.from).row > 1)
          throw cannotKeep("a form control linked to the tracker tab");
        return ref;
      });
  }
}
