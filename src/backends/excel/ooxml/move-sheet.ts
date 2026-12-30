/** The cells of a tab and the blocks around them, for a row map (excel LLD §6.3). */
import { unsupported } from "./error";
import { shiftRefs } from "./formula";
import { type FormulaMover, type Rule, WHAT } from "./move-formulas";
import type { RowEdits } from "./move-edits";
import { parseArea, parseSqref, printArea } from "./refs";
import type { RowMap } from "./row-map";
import type { Worksheet } from "./worksheet";
import { escape, setAttr, setText, spliceEl, type Edit, type El } from "./xml";

interface Master {
  row: number;
  col: number;
  f: string;
}

/** The first cell of every shared formula, by its number. */
function sharedMasters(sheet: Worksheet): Map<string, Master> {
  const masters = new Map<string, Master>();
  for (const { number, cells } of sheet.eachRow())
    for (const c of cells) {
      const f = c.el.child("f");
      if (f?.attr("t") !== "shared" || f.text === "") continue;
      masters.set(f.attr("si") ?? "", { row: number, col: c.col, f: f.text });
    }
  return masters;
}

/** A shared formula as its cell reads it. */
const ownFormula = (m: Master, row: number, col: number): string =>
  shiftRefs(m.f, row - m.row, col - m.col);

/** The cell with a plain formula in place of its shared one. */
const writtenOut = (el: El, f: El, text: string): string =>
  spliceEl(el, [
    {
      start: f.start,
      end: f.end,
      text: `<${f.qname}>${escape(text)}</${f.qname}>`,
    },
  ]);

/** Gives every cell of a shared formula its own, so that one of them can change. */
export function expandShared(sheet: Worksheet): void {
  const masters = sharedMasters(sheet);
  if (masters.size === 0) return;
  sheet.mapCells((el, row, col) => {
    const f = el.child("f");
    const from =
      f?.attr("t") === "shared" ? masters.get(f.attr("si") ?? "") : undefined;
    return f === undefined || from === undefined
      ? null
      : writtenOut(el, f, ownFormula(from, row, col));
  });
}

export class SheetMover {
  private readonly map: RowMap;

  constructor(
    private readonly formulas: FormulaMover,
    private readonly edits: RowEdits,
  ) {
    this.map = edits.map;
  }

  run(sheet: Worksheet, host: string, isMain: boolean): void {
    this.moveCells(sheet, host, isMain);
    sheet.editFrame(this.frameEdits(sheet.frame, host, isMain));
  }

  // ---- cells ----

  private moveCells(sheet: Worksheet, host: string, isMain: boolean): void {
    const masters = sharedMasters(sheet);
    sheet.mapCells((el, row, col) => {
      const f = el.child("f");
      if (f === undefined) return null;
      const type = f.attr("t");
      if (type === "shared") {
        const from = masters.get(f.attr("si") ?? "");
        if (from === undefined) return null;
        const text = this.formulas.absolute(
          ownFormula(from, row, col),
          host,
          WHAT.formula,
        );
        if (!this.map.moves) return null;
        // Written out: after a move the cells no longer follow one pattern.
        return writtenOut(el, f, text);
      }
      const edits: Edit[] = [];
      if (isMain && type !== undefined && type !== "normal") {
        const area = parseArea(f.attr("ref") ?? "");
        if (area) {
          if (area.top !== area.bottom && this.map.reaches(area))
            throw unsupported(WHAT.fill);
          this.edits.areaAttr(
            f,
            "ref",
            edits,
            (a) => this.map.mapSpan(a),
            WHAT.fill,
          );
        }
        for (const name of ["r1", "r2"])
          if (type === "dataTable") this.edits.cellAttr(f, name, edits);
      }
      this.edits.formulaText(f, edits, (t) =>
        this.formulas.absolute(t, host, WHAT.formula),
      );
      return edits.length === 0 ? null : spliceEl(el, edits);
    });
  }

  // ---- around the cells ----

  private frameEdits(frame: El, host: string, isMain: boolean): Edit[] {
    const edits: Edit[] = [];
    for (const block of frame.children) {
      if (isMain) this.mainBlock(block, edits);
      if (block.name === "hyperlinks")
        for (const el of block.children) this.link(el, host, isMain, edits);
      else if (block.name === "conditionalFormatting")
        this.ruled(block, host, isMain, edits);
      else if (block.name === "dataValidations")
        for (const v of block.children) this.ruled(v, host, isMain, edits);
      else if (block.name === "extLst")
        for (const el of block.descendants()) {
          if (
            el.name === "conditionalFormatting" ||
            el.name === "dataValidation"
          )
            this.ruled(el, host, isMain, edits);
          else if (el.name === "sparkline" || el.name === "sparklineGroup")
            this.sparkline(el, host, isMain, edits);
        }
    }
    return edits;
  }

  private mainBlock(block: El, edits: Edit[]): void {
    switch (block.name) {
      case "mergeCells":
        for (const m of block.children)
          this.edits.areaAttr(
            m,
            "ref",
            edits,
            (a) =>
              a.top !== a.bottom && this.map.reaches(a)
                ? null
                : this.map.mapSpan(a),
            WHAT.merge,
          );
        break;
      case "autoFilter":
      case "sortState":
        this.edits.list(block, edits, true);
        break;
      case "cellWatches":
        for (const w of block.children) this.edits.cellAttr(w, "r", edits);
        break;
      case "ignoredErrors":
      case "protectedRanges":
        for (const el of block.children)
          if (el.attr("sqref") !== undefined)
            this.edits.moveSqref(el.attr("sqref") as string, (text) =>
              edits.push(setAttr(el, "sqref", text)),
            );
    }
  }

  private link(el: El, host: string, isMain: boolean, edits: Edit[]): void {
    const own: Edit[] = [];
    // With a relationship, `location` is the `#fragment` of an address elsewhere, not a cell.
    if (el.nsAttr("id") === undefined)
      this.edits.formulaAttr(el, "location", own, (f) =>
        this.formulas.absolute(f, host, WHAT.formula),
      );
    const area = isMain ? parseArea(el.attr("ref") ?? "") : null;
    const spans = area ? this.map.splitSpan(area, false) : [];
    const [first, ...more] = spans;
    if (
      area === null ||
      first === undefined ||
      !this.map.moves ||
      (more.length === 0 &&
        first.top === area.top &&
        first.bottom === area.bottom)
    ) {
      edits.push(...own);
      return;
    }
    // One element per run of rows: a link has a single area.
    const text = spans
      .map((s) =>
        spliceEl(el, [
          ...own,
          setAttr(el, "ref", printArea({ ...area, ...s })),
        ]),
      )
      .map((xml, i) =>
        i === 0 ? xml : xml.replace(/\s\w+:uid\s*=\s*"[^"]*"/, ""),
      )
      .join("");
    edits.push({ start: el.start, end: el.end, text });
  }

  /** Formatting or validation: an `sqref` as attribute or element, and formulas relative to it. */
  private ruled(el: El, host: string, isMain: boolean, edits: Edit[]): void {
    const own = [...el.descendants()];
    const inner = own.find((d) => d.name === "sqref");
    const text = el.attr("sqref") ?? inner?.text;
    if (text === undefined) return;
    let change: (f: string) => string;
    if (isMain) {
      const delta = this.edits.moveSqref(text, (next) =>
        edits.push(
          inner && el.attr("sqref") === undefined
            ? setText(inner, next)
            : setAttr(el, "sqref", next),
        ),
      );
      const rule = this.ruleOf(text, delta);
      change = (f) => this.formulas.placed(f, host, WHAT.formula, rule);
    } else {
      const areas = parseSqref(text) ?? [];
      const height =
        Math.max(...areas.map((a) => a.bottom)) -
        Math.min(...areas.map((a) => a.top)) +
        1;
      change = (f) => this.formulas.reaching(f, host, WHAT.formula, height);
    }
    for (const d of own) {
      if (["formula", "formula1", "formula2", "f"].includes(d.name)) {
        // The 2010 form keeps its text one level down, in `xm:f`.
        if (d.children.length === 0) this.edits.formulaText(d, edits, change);
      } else if (d.name === "cfvo")
        this.edits.formulaAttr(d, "val", edits, change);
    }
  }

  private ruleOf(sqref: string, delta: number): Rule {
    // `moveSqref` has read the list.
    const areas = parseSqref(sqref) ?? [];
    const top = Math.min(...areas.map((a) => a.top));
    const bottom = Math.max(...areas.map((a) => a.bottom));
    let next = 2;
    for (const a of [...areas].sort((x, y) => x.top - y.top))
      if (a.top <= next) next = Math.max(next, a.bottom + 1);
    return {
      top,
      delta,
      concrete: top === bottom || !this.map.reaches({ top, bottom }),
      all: top <= 2 && next > this.map.last,
    };
  }

  private sparkline(
    el: El,
    host: string,
    isMain: boolean,
    edits: Edit[],
  ): void {
    const f = el.child("f");
    if (f)
      this.edits.formulaText(f, edits, (t) =>
        this.formulas.absolute(t, host, WHAT.chart),
      );
    const at = el.child("sqref");
    if (at && isMain)
      this.edits.moveSqref(at.text, (text) => edits.push(setText(at, text)));
  }
}
