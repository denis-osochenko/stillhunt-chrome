/** A conditional format or a validation after a line changed (excel LLD §6.4). */
import { unsupported } from "../error";
import { followRows, type LineMap } from "../line-map";
import type { FormulaMover } from "../move-formulas";
import { parseSqref, printSqref, type Area } from "../refs";
import {
  parseXml,
  setAttr,
  setText,
  splice,
  spliceEl,
  type Edit,
  type El,
} from "../xml";

const FORMULAS = new Set(["formula", "formula1", "formula2", "f"]);
/** Rules that compare the cells of their whole range with each other: in pieces they would not. */
const COMPARING = new Set([
  "colorScale",
  "dataBar",
  "iconSet",
  "top10",
  "aboveAverage",
  "duplicateValues",
  "uniqueValues",
]);

/** A further copy of a rule: ids are the first one's alone. */
const secondCopy = (xml: string): string =>
  xml
    .replace(/\s\w+:uid\s*=\s*"[^"]*"/g, "")
    // The link to the 2010 form of a rule.
    .replace(/<(\w+:)?extLst>(?:(?!<\/\1?extLst>)[\s\S])*<\/\1?extLst>/g, "")
    .replace(/(\sid\s*=\s*")\{[^"]*\}"/g, (_, attr: string) => {
      return `${attr}{${crypto.randomUUID().toUpperCase()}}"`;
    });

/** One rule over `sqref`: the element itself, or a `cfRule` of a block. */
interface Part {
  sqref: string;
  xml: string;
}

interface Context {
  map: LineMap;
  mover: FormulaMover;
  host: { title: string; own: boolean };
  areas: Area[];
}

/** The rule's text for each set of areas over which its cells read alike. */
function parts(rule: El, ctx: Context): Part[] {
  const all = [...rule.descendants()];
  // The 2010 form keeps its text one level down, in `xm:f`.
  const texts = all.filter(
    (d) => FORMULAS.has(d.name) && d.children.length === 0,
  );
  const values = all.filter(
    (d) => d.name === "cfvo" && d.attr("val") !== undefined,
  );
  const before = [
    ...texts.map((d) => d.text),
    ...values.map((d) => d.attr("val") as string),
  ];
  const { map, mover, host, areas } = ctx;
  let blocks = followRows(map, mover, host, areas, before);
  if (blocks.length > 1 && COMPARING.has(rule.attr("type") ?? "")) {
    const size = (list: readonly Area[]): number =>
      list.reduce((n, a) => n + a.bottom - a.top + 1, 0);
    const [most] = [...blocks].sort((a, b) => size(b.areas) - size(a.areas));
    blocks = [
      {
        areas: host.own ? map.mapAreas(areas) : areas,
        formulas: most?.formulas ?? [],
      },
    ];
  }
  return blocks.map((block, n) => {
    const edits: Edit[] = [];
    block.formulas.forEach((f, i) => {
      if (f === before[i]) return;
      const d = texts[i];
      edits.push(
        d ? setText(d, f) : setAttr(values[i - texts.length] as El, "val", f),
      );
    });
    const xml = spliceEl(rule, edits);
    return {
      sqref: printSqref(block.areas),
      xml: n === 0 ? xml : secondCopy(xml),
    };
  });
}

/**
 * The text that takes the place of `el`, a `conditionalFormatting` or a `dataValidation`: one
 * element for each set of areas its rules end up over. Empty when nothing of it is left.
 */
export function followRule(
  el: El,
  sqref: string,
  map: LineMap,
  mover: FormulaMover,
  host: { title: string; own: boolean },
): string {
  const areas = parseSqref(sqref);
  if (areas === null) throw unsupported(map.what.unknown);
  const ctx: Context = { map, mover, host, areas };
  const inner = [...el.descendants()].find((d) => d.name === "sqref");
  const at = el.attr("sqref") === undefined ? inner : undefined;
  const old = printSqref(map.asIs(areas));
  const rules = el.children.filter((c) => c.name === "cfRule");

  /** `el` over other areas, with `more` edits. */
  const over = (next: string, more: Edit[]): string => {
    const edits = [...more];
    if (next !== old)
      edits.push(at ? setText(at, next) : setAttr(el, "sqref", next));
    return spliceEl(el, edits);
  };

  // A validation is its own rule: its `sqref` is inside what `parts` rewrites.
  if (el.name !== "conditionalFormatting" || rules.length === 0)
    return parts(el, ctx)
      .map(({ sqref: next, xml }) => {
        if (next === old) return xml;
        // Its own text holds the `sqref`, as an attribute or as `xm:sqref`.
        const own = parseXml(xml);
        const child = [...own.descendants()].find((d) => d.name === "sqref");
        return splice(xml, [
          at && child ? setText(child, next) : setAttr(own, "sqref", next),
        ]);
      })
      .join("");

  const blocks = new Map<string, string[]>();
  for (const rule of rules)
    for (const { sqref: next, xml } of parts(rule, ctx))
      blocks.set(next, [...(blocks.get(next) ?? []), xml]);
  return [...blocks]
    .map(([next, list], n) => {
      const edits: Edit[] = rules.map((r, i) => ({
        start: r.start,
        end: r.end,
        text: i === 0 ? list.join("") : "",
      }));
      const xml = over(next, edits);
      // The block's id is the first one's.
      return n === 0
        ? xml
        : xml.replace(/^<[^>]*>/, (tag) =>
            tag.replace(/\s\w+:uid\s*=\s*"[^"]*"/, ""),
          );
    })
    .join("");
}
