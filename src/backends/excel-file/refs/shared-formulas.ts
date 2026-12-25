/**
 * The cell formulas of a tab (excel HLD §4.1). Before the main tab's rows move, a
 * shared group is written out: each member becomes its own formula, shifted from
 * the master by the member's offset. Other tabs expand only the groups that refer
 * to the main tab. Array formulas of the main tab keep their rows.
 */
import {
  shiftFormula,
  mapFormula,
  touches,
  type RefScope,
} from "./formula-refs";
import { formatCell, formatRange } from "./a1";
import type { Sheet } from "../book/sheet";
import {
  attr,
  child,
  textOf,
  setAttr,
  type XmlElement,
} from "../container/xml";
import { fileError, unsupported } from "../errors";
import {
  type Ctx,
  jobRowsIn,
  mapping,
  movedRange,
  readRange,
  setAttrIfChanged,
  setTextIfChanged,
} from "./plan";

interface Cell {
  row0: number;
  col0: number;
  f: XmlElement;
}

/** The cells of a sheet that hold a formula, in row then column order. */
function formulaCells(sheet: Sheet): Cell[] {
  const out: Cell[] = [];
  for (const key of sheet.formulas()) {
    const [r, c] = key.split(":").map(Number) as [number, number];
    const f = sheet.cell(r, c) && child(sheet.cell(r, c) as XmlElement, "f");
    if (f) out.push({ row0: r, col0: c, f });
  }
  return out.sort((a, b) => a.row0 - b.row0 || a.col0 - b.col0);
}

function texts(tab: string, addr: string) {
  return {
    partial: `a formula in ${tab}!${addr} that uses only some of the job rows`,
  };
}

/** Queues the writes of a formula's text, and of the attributes of an expanded group. */
function writeFormula(
  ctx: Ctx,
  part: string,
  f: XmlElement,
  text: string,
  expanded: boolean,
): void {
  if (expanded) {
    ctx.push(() => {
      setAttr(f, "t", undefined);
      setAttr(f, "si", undefined);
      setAttr(f, "ref", undefined);
    }, part);
  }
  setTextIfChanged(ctx, part, f, text);
}

/** The scope of a cell's formula: on the main tab it knows the row of its own cell. */
function cellScope(scope: RefScope, isMain: boolean, row0: number): RefScope {
  return isMain ? { ...scope, row: row0 + 1 } : scope;
}

/** Plans every formula of a sheet: its text, its shared group, its array ref and its data table. */
export function planFormulas(ctx: Ctx, sheet: Sheet): void {
  const isMain = sheet.part === ctx.main.part;
  const scope: RefScope = {
    main: ctx.main.title,
    home: sheet.title,
    tabs: ctx.tabs,
  };
  const cells = formulaCells(sheet);
  const masters = new Map<string, Cell>();
  for (const c of cells) {
    if (attr(c.f, "t") === "shared" && attr(c.f, "ref") !== undefined) {
      masters.set(attr(c.f, "si") ?? "", c);
    }
  }
  for (const c of cells) {
    const f = c.f;
    const t = attr(f, "t");
    const addr = formatCell({ row: c.row0 + 1, col: c.col0 });
    const text = texts(sheet.title, addr);
    if (t === "dataTable") {
      if (isMain) throw unsupported("a what-if data table");
      continue;
    }
    if (t === "shared") {
      planShared(ctx, sheet, c, masters, scope, isMain, text);
      continue;
    }
    if (t === "array" && isMain) {
      planArray(ctx, sheet, f);
    }
    const own = textOf(f);
    if (own === "") continue;
    const here = cellScope(scope, isMain, c.row0);
    const next = mapping(() => mapFormula(own, here, ctx.map), text);
    setTextIfChanged(ctx, sheet.part, f, next);
  }
}

function planShared(
  ctx: Ctx,
  sheet: Sheet,
  c: Cell,
  masters: Map<string, Cell>,
  scope: RefScope,
  isMain: boolean,
  text: { partial: string },
): void {
  const f = c.f;
  const si = attr(f, "si") ?? "";
  const master = masters.get(si);
  const own = textOf(f);
  const masterText = master ? textOf(master.f) : own;
  if (!master && own === "") throw fileError("FileUnreadable");
  if (!isMain && !touches(masterText, scope)) return;
  // A member that has its own text keeps it; a master keeps its text too.
  const base =
    own !== ""
      ? own
      : shiftFormula(
          masterText,
          c.row0 - (master as Cell).row0,
          c.col0 - (master as Cell).col0,
        );
  const here = cellScope(scope, isMain, c.row0);
  const next = mapping(() => mapFormula(base, here, ctx.map), text);
  writeFormula(ctx, sheet.part, f, next, true);
}

function planArray(ctx: Ctx, sheet: Sheet, f: XmlElement): void {
  const ref = attr(f, "ref");
  if (ref === undefined) return;
  const r = readRange(ref);
  const refuse = () => unsupported("an array formula across job rows");
  if (jobRowsIn(ctx.map.last, r.from.row, r.to.row) > 1) throw refuse();
  const moved = movedRange(ctx.map, r);
  if (!moved) throw refuse();
  setAttrIfChanged(ctx, sheet.part, f, "ref", formatRange(moved));
}
