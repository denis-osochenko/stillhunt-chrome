/** Everything on a worksheet, besides cell formulas, that names rows: formats, validation, links and filters. */
import { unsupported } from "./file";
import { mapFormula, shiftOffsets, type Context } from "./formula-refs";
import {
  areaName,
  mapArea,
  mapSpan,
  parseArea,
  parseSqref,
  sqrefName,
  type Area,
} from "./refs";
import type { Worksheet } from "./sheet";
import {
  child,
  children,
  descendants,
  elements,
  getAttr,
  getRelId,
  local,
  setAttr,
  setText,
  textContent,
  type XElement,
} from "./xml";

interface RuleBlock {
  areas: Area[];
  setAreas: (areas: Area[]) => void;
  /** Formulas whose offset rows count from the top of the areas. */
  formulas: { text: string; set: (t: string) => void }[];
}

const textSlot = (el: XElement) => ({
  text: textContent(el),
  set: (t: string) => setText(el, t),
});

const attrSlot = (el: XElement, name: string) => ({
  text: getAttr(el, name) ?? "",
  set: (t: string) => setAttr(el, name, t),
});

/** A format or validation rule: its range follows the rows, and so do its formulas. */
function rule(
  c: Context,
  sheet: Worksheet,
  onMain: boolean,
  block: RuleBlock,
): void {
  const { move } = c.pass;
  const what = "a formatting rule";
  const next = block.formulas.map((f) =>
    mapFormula(c, f.text, { onMain, what, offsets: true }),
  );
  if (!move) return;
  let shift = 0;
  if (onMain) {
    const areas = block.areas.flatMap((a) => mapArea(move, a));
    const top = (list: Area[]) => Math.min(...list.map((a) => a.r1));
    if (block.areas.length > 0 && areas.length > 0) {
      shift = top(areas) - top(block.areas);
      block.setAreas(areas);
    }
  }
  block.formulas.forEach((f, i) => {
    const text = shiftOffsets(c, next[i] as string, shift);
    if (text !== f.text) {
      f.set(text);
      sheet.touch();
    }
  });
  if (onMain) sheet.touch();
}

const sqrefBlock = (
  el: XElement,
  formulas: RuleBlock["formulas"],
): RuleBlock => ({
  areas: parseSqref(getAttr(el, "sqref") ?? ""),
  setAreas: (areas) => setAttr(el, "sqref", sqrefName(areas)),
  formulas,
});

function formatsAndValidation(
  c: Context,
  sheet: Worksheet,
  onMain: boolean,
): void {
  for (const block of children(sheet.root, "conditionalFormatting")) {
    const formulas = [
      ...descendants(block, "formula").map(textSlot),
      // Any threshold may name a cell, whatever its type.
      ...descendants(block, "cfvo")
        .filter((v) => getAttr(v, "val") !== undefined)
        .map((v) => attrSlot(v, "val")),
    ];
    rule(c, sheet, onMain, sqrefBlock(block, formulas));
  }
  const validations = sheet.part("dataValidations");
  for (const v of validations ? children(validations, "dataValidation") : []) {
    const formulas = elements(v)
      .filter((e) => local(e.name).startsWith("formula"))
      .map(textSlot);
    rule(c, sheet, onMain, sqrefBlock(v, formulas));
  }
}

/** Office 2010+ extensions: rules and sparklines with `xm:f` and `xm:sqref`. */
function extensions(c: Context, sheet: Worksheet, onMain: boolean): void {
  const ext = sheet.part("extLst");
  if (!ext) return;
  const visit = (el: XElement): void => {
    const sqref = child(el, "sqref");
    const formulas = () => descendants(el, "f").map(textSlot);
    if (sqref && local(el.name) !== "sparkline") {
      rule(c, sheet, onMain, {
        areas: parseSqref(textContent(sqref)),
        setAreas: (areas) => setText(sqref, sqrefName(areas)),
        formulas: formulas(),
      });
      return;
    }
    if (local(el.name) === "f") {
      const slot = textSlot(el);
      const text = mapFormula(c, slot.text, { onMain, what: "a sparkline" });
      if (c.pass.move && text !== slot.text) {
        slot.set(text);
        sheet.touch();
      }
    }
    if (sqref && onMain && c.pass.move) {
      const move = c.pass.move;
      const areas = parseSqref(textContent(sqref));
      setText(sqref, sqrefName(areas.flatMap((a) => mapArea(move, a))));
      sheet.touch();
    }
    for (const e of elements(el)) visit(e);
  };
  visit(ext);
}

function links(c: Context, sheet: Worksheet, onMain: boolean): void {
  const list = sheet.part("hyperlinks");
  if (!list) return;
  const { move } = c.pass;
  const next: XElement[] = [];
  for (const link of children(list, "hyperlink")) {
    // With a relationship, "location" is that address's fragment, not a cell.
    const location =
      getRelId(link) === undefined ? getAttr(link, "location") : undefined;
    if (location !== undefined) {
      const text = mapFormula(c, location, { onMain, what: "a link" });
      if (move && text !== location) {
        setAttr(link, "location", text);
        sheet.touch();
      }
    }
    const area = parseArea(getAttr(link, "ref") ?? "");
    if (!move || !onMain || !area) {
      next.push(link);
      continue;
    }
    for (const a of mapArea(move, area)) {
      const copy = structuredClone(link);
      setAttr(copy, "ref", areaName(a));
      next.push(copy);
    }
    sheet.touch();
  }
  list.children = next;
}

/** Parts of the main tab only: merges, the filter and ranged settings. */
function mainOnly(c: Context, sheet: Worksheet): void {
  const { move, last } = c.pass;
  if (sheet.part("controls") || sheet.part("oleObjects"))
    throw unsupported("form controls or embedded objects");
  if (sheet.part("scenarios")) throw unsupported("what-if scenarios");
  const merges = sheet.part("mergeCells");
  for (const merge of merges ? children(merges, "mergeCell") : []) {
    const area = parseArea(getAttr(merge, "ref") ?? "");
    if (!area) continue;
    if (area.r1 < area.r2 && area.r2 >= 2 && area.r1 <= last)
      throw unsupported("merged cells that span several rows");
    if (!move) continue;
    const [r1, r2] = mapSpan(move, area.r1, area.r2);
    setAttr(merge, "ref", areaName({ ...area, r1, r2 }));
  }
  if (!move) return;
  const filter = sheet.part("autoFilter");
  const area = filter && parseArea(getAttr(filter, "ref") ?? "");
  if (filter && area) {
    const [r1, r2] = mapSpan(move, area.r1, area.r2);
    setAttr(filter, "ref", areaName({ ...area, r1, r2 }));
  }
  for (const [list, item] of [
    ["ignoredErrors", "ignoredError"],
    ["protectedRanges", "protectedRange"],
  ] as const) {
    const parent = sheet.part(list);
    for (const el of parent ? children(parent, item) : []) {
      const areas = parseSqref(getAttr(el, "sqref") ?? "");
      setAttr(el, "sqref", sqrefName(areas.flatMap((a) => mapArea(move, a))));
    }
  }
}

export function sheetReferences(
  c: Context,
  sheet: Worksheet,
  onMain: boolean,
): void {
  if (onMain) mainOnly(c, sheet);
  formatsAndValidation(c, sheet, onMain);
  extensions(c, sheet, onMain);
  links(c, sheet, onMain);
}
