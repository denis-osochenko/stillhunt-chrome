// Comments of the main tab move with their jobs: the classic ones, their VML
// shapes, and threaded ones (excel LLD §2.1).
import { parseArea } from "./a1";
import { mapRow, type RowMap } from "./row-map";
import type { Workbook } from "./workbook";
import {
  attr,
  descendants,
  parseXml,
  serializeDocument,
  setAttr,
  type XmlElement,
} from "./xml";

function moveRefs(
  list: XmlElement,
  name: "comment" | "threadedComment",
  map: RowMap,
): boolean {
  let changed = false;
  for (const comment of descendants(list, name)) {
    const ref = attr(comment, "ref");
    if (ref === undefined) continue;
    const { rows } = parseArea(ref);
    const row = mapRow(map, rows[0]);
    if (row === rows[0]) continue;
    setAttr(comment, "ref", ref.replace(/\d+/, String(row)));
    changed = true;
  }
  return changed;
}

/** Excel wants classic comments in cell order. */
function sortComments(root: XmlElement): void {
  for (const list of descendants(root, "commentList")) {
    const key = (c: XmlElement): number => {
      const { rows, cols } = parseArea(attr(c, "ref") ?? "A1");
      return rows[0] * 16384 + cols[0];
    };
    const items = list.children.filter(
      (c): c is XmlElement => typeof c !== "string",
    );
    list.children = items.sort((a, b) => key(a) - key(b));
  }
}

/** Old VML is not always XML, so each note's shape is patched as text. */
function moveShapes(vml: string, map: RowMap): string {
  return vml.replace(/<(\w+:)?shape\b[\s\S]*?<\/\1shape>/g, (shape: string) => {
    const row = /<x:Row>\s*(\d+)\s*<\/x:Row>/.exec(shape);
    if (!row) return shape;
    const from = Number(row[1]);
    // VML counts rows from 0.
    const by = mapRow(map, from + 1) - 1 - from;
    if (by === 0) return shape;
    return shape
      .replace(row[0], `<x:Row>${from + by}</x:Row>`)
      .replace(
        /(<x:Anchor>)([\s\S]*?)(<\/x:Anchor>)/,
        (_, open: string, list: string, close: string) => {
          const values = list
            .split(",")
            .map((v, i) =>
              i === 2 || i === 6
                ? v.replace(/\d+/, (n) => String(Math.max(0, Number(n) + by)))
                : v,
            );
          return `${open}${values.join(",")}${close}`;
        },
      );
  });
}

export function moveComments(wb: Workbook, main: string, map: RowMap): void {
  const tab = wb.tab(main);
  if (!tab) return;
  for (const rel of wb.pkg.relationships(tab.part)) {
    if (rel.external || !wb.pkg.has(rel.target)) continue;
    if (rel.type === "vmlDrawing") {
      const text = wb.pkg.text(rel.target);
      const next = moveShapes(text, map);
      if (next !== text) wb.pkg.set(rel.target, next);
    } else if (rel.type === "comments" || rel.type === "threadedComment") {
      const doc = parseXml(wb.pkg.text(rel.target));
      const classic = rel.type === "comments";
      const name = classic ? "comment" : "threadedComment";
      if (!moveRefs(doc.root, name, map)) continue;
      if (classic) sortComments(doc.root);
      wb.pkg.set(rel.target, serializeDocument(doc));
    }
  }
}
