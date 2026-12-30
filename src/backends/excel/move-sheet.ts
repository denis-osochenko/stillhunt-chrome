/** Moves what lies on the job rows along with them: formats, links, comments, pictures, tables. */
import { isOurFormula } from "@/tracker/formulas";
import { cannotKeep } from "./ooxml/errors";
import {
  formatRange,
  formatSqref,
  parseCell,
  parseRange,
  parseSqref,
  type Range,
} from "./ooxml/refs";
import type { Sheet } from "./ooxml/sheet";
import type { XmlElement } from "./ooxml/xml";
import type { RefMover } from "./move-refs";
import type { RowMove } from "./row-move";
import type { Workbook } from "./workbook";

const RULE = "a rule that compares only some of the job rows";
const top = (ranges: readonly Range[]): number =>
  Math.min(...ranges.map((r) => r.r1));

export class SheetMover {
  private readonly move: RowMove;

  constructor(
    private readonly wb: Workbook,
    private readonly main: Sheet,
    private readonly refs: RefMover,
  ) {
    this.move = refs.move;
  }

  all(): void {
    this.refuseWhatCannotMove();
    for (const sheet of this.wb.sheets) {
      this.rules(sheet);
      this.links(sheet);
    }
    if (this.move.isNone) return;
    this.areas();
    this.tables();
    this.filter();
    this.comments();
    this.pictures();
    this.main.moveRows((r) => this.move.row(r));
  }

  /** Things on the job rows that lose their meaning when the rows change places. */
  private refuseWhatCannotMove(): void {
    const { main } = this;
    const acrossJobs = (ref: string | undefined): boolean => {
      const r = parseRange(ref ?? "");
      return r !== null && r.r1 !== r.r2 && this.move.hits(r.r1, r.r2);
    };
    if (
      main.root
        .first("mergeCells")
        ?.all("mergeCell")
        .some((m) => acrossJobs(m.get("ref")))
    )
      throw cannotKeep("cells merged across several job rows");
    for (const { el } of main.formulas()) {
      const type = el.get("t");
      if (type === "dataTable") throw cannotKeep("a what-if data table");
      if (type === "array" && acrossJobs(el.get("ref")))
        throw cannotKeep("a formula that fills several job rows");
    }
    if (main.root.first("scenarios") !== undefined)
      throw cannotKeep("what-if scenarios");
    for (const { kind, target } of this.wb.pkg.rels(main.part)) {
      if (kind === "pivotTable")
        throw cannotKeep("a pivot table on the tab with your jobs");
      if (/^(?:oleObject|package|ctrlProp|control)$/.test(kind))
        throw cannotKeep("controls or embedded objects on the job rows");
      if (kind === "tableSingleCells") throw cannotKeep("an XML map");
      if (kind === "table") {
        const table = this.wb.pkg.xml(target);
        const range = parseRange(table.get("ref") ?? "");
        if (range === null || !this.move.hits(range.r1, range.r2)) continue;
        if ((table.int("totalsRowCount") ?? 0) > 0)
          throw cannotKeep("a table with a total row");
        if (range.r1 !== 1)
          throw cannotKeep("a table that holds only some of the job rows");
      }
    }
  }

  /** Where the areas of `sqref` go; an area over some of the jobs follows each of them. */
  private sqref(sqref: string): Range[] {
    return parseSqref(sqref).flatMap((r) =>
      this.move.split(r.r1, r.r2).map((rows) => ({ ...r, ...rows })),
    );
  }

  /** Conditional formats, dropdowns and other settings that name an area of the tab. */
  private rules(sheet: Sheet): void {
    const isMain = this.refs.isMain(sheet.name);
    for (const el of this.ruleElements(sheet.root)) {
      const area = el.first("sqref") ?? [...el.descendants("sqref")][0];
      const before = el.get("sqref") ?? area?.text() ?? "";
      const old = parseSqref(before);
      if (old.length === 0) continue;
      const next = isMain ? this.sqref(before) : old;
      const down = top(next) - top(old);
      for (const f of this.ruleFormulas(el)) {
        const text = f.text();
        if (isOurFormula(text)) continue;
        const moved = this.refs.ruleFormula(text, sheet.name, down, RULE);
        if (moved === text) continue;
        f.setText(moved);
        sheet.touch();
      }
      for (const limit of el.descendants("cfvo")) {
        const text = limit.get("val") ?? "";
        const moved = this.refs.ruleFormula(text, sheet.name, down, RULE);
        if (moved === text) continue;
        limit.set("val", moved);
        sheet.touch();
      }
      if (formatSqref(next) === formatSqref(old)) continue;
      if (el.get("sqref") !== undefined) el.set("sqref", formatSqref(next));
      else area?.setText(formatSqref(next));
      sheet.touch();
    }
    for (const group of sheet.root.descendants("sparklineGroup")) {
      const what = "sparklines that show only some of the job rows";
      for (const f of group.descendants("f")) {
        const moved = this.refs.formula(f.text(), sheet.name, what);
        if (moved === f.text()) continue;
        f.setText(moved);
        sheet.touch();
      }
      for (const place of isMain ? group.descendants("sqref") : []) {
        place.setText(formatSqref(this.sqref(place.text())));
        if (!this.move.isNone) sheet.touch();
      }
    }
  }

  private ruleElements(root: XmlElement): XmlElement[] {
    const ext = root.first("extLst");
    return [
      ...root.all("conditionalFormatting"),
      ...(root.first("dataValidations")?.all("dataValidation") ?? []),
      ...(root.first("protectedRanges")?.all("protectedRange") ?? []),
      ...(root.first("ignoredErrors")?.all("ignoredError") ?? []),
      ...(ext === undefined
        ? []
        : [
            ...ext.descendants("conditionalFormatting"),
            ...ext.descendants("dataValidation"),
          ]),
    ];
  }

  private ruleFormulas(el: XmlElement): XmlElement[] {
    return ["formula", "formula1", "formula2", "f"].flatMap((name) =>
      [...el.descendants(name)].filter((f) => f.elements().length === 0),
    );
  }

  private links(sheet: Sheet): void {
    const list = sheet.root.first("hyperlinks");
    if (list === undefined) return;
    const isMain = this.refs.isMain(sheet.name);
    const what = "a link to only some of the job rows";
    const out: XmlElement[] = [];
    let changed = false;
    for (const link of list.elements()) {
      const place = link.get("location");
      if (place !== undefined) {
        const moved = this.refs.formula(place, sheet.name, what);
        if (moved !== place) {
          link.set("location", moved);
          changed = true;
        }
      }
      const ref = link.get("ref") ?? "";
      const areas = isMain ? this.sqref(ref) : [];
      if (
        areas.length === 0 ||
        formatSqref(areas) === formatSqref(parseSqref(ref))
      ) {
        out.push(link);
        continue;
      }
      changed = true;
      for (const area of areas)
        out.push(link.clone().set("ref", formatRange(area)));
    }
    if (!changed) return;
    list.children = out;
    sheet.touch();
  }

  /** Merged cells, one-row array formulas and watched cells. */
  private areas(): void {
    const { root } = this.main;
    const move = (el: XmlElement, name: string): void => {
      const r = parseRange(el.get(name) ?? "");
      const rows = r === null ? null : this.move.range(r.r1, r.r2, false);
      if (r !== null && rows !== null)
        el.set(name, formatRange({ ...r, ...rows }));
    };
    for (const m of root.first("mergeCells")?.all("mergeCell") ?? [])
      move(m, "ref");
    for (const w of root.first("cellWatches")?.all("cellWatch") ?? [])
      move(w, "r");
    for (const { el } of this.main.formulas())
      if (el.get("t") === "array") move(el, "ref");
  }

  /** An area with a header in row 1 always holds all jobs, new ones too. */
  private withHeader(el: XmlElement): boolean {
    const r = parseRange(el.get("ref") ?? "");
    if (r === null) return false;
    const rows =
      r.r1 === 1 && r.r2 <= this.move.last
        ? { r1: 1, r2: this.move.newLast }
        : this.move.range(r.r1, r.r2);
    if (rows === null) return false;
    const next = formatRange({ ...r, ...rows });
    if (next === el.get("ref")) return false;
    el.set("ref", next);
    return true;
  }

  private sortState(owner: XmlElement): void {
    for (const s of owner.all("sortState")) {
      const areas = [s, ...s.all("sortCondition")];
      for (const el of areas) {
        const r = parseRange(el.get("ref") ?? "");
        const rows = r === null ? null : this.move.range(r.r1, r.r2);
        if (r !== null && rows !== null)
          el.set("ref", formatRange({ ...r, ...rows }));
      }
    }
  }

  private tables(): void {
    for (const { kind, target } of this.wb.pkg.rels(this.main.part)) {
      if (kind !== "table") continue;
      const table = this.wb.pkg.xml(target);
      this.withHeader(table);
      const filter = table.first("autoFilter");
      if (filter !== undefined) this.withHeader(filter);
      this.sortState(table);
      this.wb.pkg.touch(target);
    }
  }

  /** The tab's filter and the hidden name Excel keeps for it. */
  private filter(): void {
    const filter = this.main.root.first("autoFilter");
    if (filter === undefined) return;
    this.withHeader(filter);
    this.sortState(this.main.root);
    syncFilterName(this.wb, this.main);
    this.main.touch();
  }

  private comments(): void {
    const { pkg } = this.wb;
    for (const { kind, target } of pkg.rels(this.main.part)) {
      if (kind === "comments" || kind === "threadedComment") {
        const root = pkg.find(target);
        if (root === undefined) continue;
        for (const name of ["comment", "threadedComment"])
          for (const c of root.descendants(name)) {
            const at = parseCell(c.get("ref") ?? "");
            if (at === null) continue;
            const row = this.move.row(at.row);
            c.set(
              "ref",
              formatRange({ r1: row, r2: row, c1: at.col, c2: at.col }),
            );
          }
        pkg.touch(target);
      } else if (kind === "vmlDrawing") {
        const text = pkg.text(target);
        if (text !== undefined)
          pkg.setText(target, moveNoteBoxes(text, this.move));
      }
    }
  }

  /** A picture that stands within one job row goes with it; anything larger floats over the tab and stays. */
  private pictures(): void {
    const { pkg } = this.wb;
    for (const { kind, target } of pkg.rels(this.main.part)) {
      if (kind !== "drawing") continue;
      const root = pkg.find(target);
      for (const anchor of root?.elements() ?? []) {
        const from = anchor.first("from")?.first("row");
        const to = anchor.first("to");
        if (from === undefined) continue;
        const row = Number(from.text()) + 1;
        const end = to?.first("row");
        const endRow = end === undefined ? undefined : Number(end.text()) + 1;
        const oneRow =
          endRow === row ||
          (endRow === row + 1 && Number(to?.first("rowOff")?.text()) === 0);
        const isPicture = anchor.first("pic") !== undefined;
        const goes = oneRow && isPicture;
        const by = (goes ? this.move.row(row) : this.move.floating(row)) - row;
        if (by === 0) continue;
        from.setText(String(row - 1 + by));
        if (endRow !== undefined) end?.setText(String(endRow - 1 + by));
        pkg.touch(target);
      }
    }
  }
}

/**
 * Comment boxes in a VML drawing: the row they belong to and the rows they
 * are drawn over. The part is edited as text because Office writes VML that
 * is not always well-formed XML.
 */
export function moveNoteBoxes(vml: string, move: RowMove): string {
  return vml.replace(
    /<(\w+:)?ClientData\b[^>]*ObjectType="Note"[\s\S]*?<\/\1?ClientData>/g,
    (box) => {
      const row = /<(?:\w+:)?Row>\s*(\d+)\s*</.exec(box)?.[1];
      if (row === undefined) return box;
      const from = Number(row) + 1;
      const by = move.row(from) - from;
      if (by === 0) return box;
      return box
        .replace(/(<(?:\w+:)?Row>\s*)\d+/, `$1${from - 1 + by}`)
        .replace(
          /(<(?:\w+:)?Anchor>)([^<]*)/,
          (_, tag: string, list: string) => {
            const n = list.split(",").map((v) => Number(v.trim()));
            if (n.length !== 8 || n.some(Number.isNaN)) return tag + list;
            // Column, offset, row, offset of the start, then of the end.
            const start = Math.max(0, (n[2] as number) + by);
            n[6] = (n[6] as number) + start - (n[2] as number);
            n[2] = start;
            return `${tag}${n.join(", ")}`;
          },
        );
    },
  );
}

/** Keeps the hidden `_FilterDatabase` name equal to the tab's filter, adding it when missing. */
export function syncFilterName(wb: Workbook, sheet: Sheet): void {
  const range = parseRange(sheet.root.first("autoFilter")?.get("ref") ?? "");
  const index = wb.sheetNames.indexOf(sheet.name);
  if (range === null) return;
  const abs = formatRange(range).replace(/([A-Z]+)(\d+)/g, "$$$1$$$2");
  const text = `'${sheet.name.replace(/'/g, "''")}'!${abs}`;
  const name = "_xlnm._FilterDatabase";
  const found = wb
    .names()
    .find(
      (n) => n.name.toLowerCase() === name.toLowerCase() && n.sheet === index,
    );
  if (found !== undefined) {
    const now = found.el.text();
    if (now.slice(now.lastIndexOf("!") + 1) === abs) return;
    found.el.setText(text);
    wb.touch();
    return;
  }
  const list =
    wb.root.first("definedNames") ?? wb.insert(wb.root.make("definedNames"));
  const el = list.make("definedName", {
    name,
    localSheetId: index,
    hidden: 1,
  });
  list.add(el).setText(text);
  wb.touch();
}
