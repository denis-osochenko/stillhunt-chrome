/**
 * The boxes of notes. The drawing need not be well-formed XML, so it is read and written as text
 * (excel LLD §6).
 */
import type { Workbook } from "../workbook";
import type { Worksheet } from "../worksheet";
import { appendTo, escape, parseXml, splice, unescape } from "../xml";
import type { Box } from "./line-data";

const REL_NS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const VML_TYPE = "application/vnd.openxmlformats-officedocument.vmlDrawing";
const NS =
  'xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"';
const SHAPE_TYPE = `<v:shapetype ${NS} id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>`;

/** The drawing the tab shows its notes with. */
function drawingOf(
  wb: Workbook,
  path: string,
  sheet: Worksheet,
): string | undefined {
  const id = sheet.frame.child("legacyDrawing")?.nsAttr("id");
  const rel = wb.pkg.rels(path).find((r) => r.id === id);
  return rel && wb.pkg.has(rel.target) ? rel.target : undefined;
}

const tagValue = (shape: string, tag: string): string | undefined =>
  new RegExp(`<(?:\\w+:)?${tag}>([^<]*)<`).exec(shape)?.[1]?.trim();

function attrOf(shape: string, name: string): string | undefined {
  const open = /^<[^>]*>/.exec(shape)?.[0] ?? "";
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(open);
  return m ? unescape(m[1] ?? m[2] ?? "") : undefined;
}

export function readBox(
  wb: Workbook,
  path: string,
  sheet: Worksheet,
  row: number,
  col: number,
): Box | undefined {
  const drawing = drawingOf(wb, path, sheet);
  if (drawing === undefined) return undefined;
  const shapes = wb.pkg
    .text(drawing)
    .match(/<(\w+:)?shape\b[\s\S]*?<\/\1?shape>/g);
  const shape = shapes?.find(
    (s) =>
      /ObjectType\s*=\s*["']Note["']/.test(s) &&
      Number(tagValue(s, "Row")) === row - 1 &&
      Number(tagValue(s, "Column")) === col - 1,
  );
  if (shape === undefined) return undefined;
  const anchor = (tagValue(shape, "Anchor") ?? "").split(",").map(Number);
  if (anchor.length !== 8 || !anchor.every(Number.isInteger)) return undefined;
  for (const i of [2, 6]) anchor[i] = (anchor[i] as number) - (row - 1);
  const fill = attrOf(shape, "fillcolor");
  return {
    anchor,
    style: attrOf(shape, "style") ?? "",
    ...(fill === undefined ? {} : { fill }),
    visible: /<(\w+:)?Visible\s*\/?>/.test(shape),
  };
}

const IDMAP = /(<(?:\w+:)?idmap\b[^>]*?\bdata\s*=\s*["'])([\d\s,]*)/;
/** Excel numbers the shapes of a drawing in blocks of this size, named in its idmap. */
const BLOCK = 1024;

const shapeIds = (text: string): number[] =>
  [...text.matchAll(/_x0000_s(\d+)/g)].map((m) => Number(m[1]));
const blocksOf = (text: string): number[] =>
  (IDMAP.exec(text)?.[2]?.match(/\d+/g) ?? []).map(Number);

/** A block no drawing has in its idmap or uses a number of. */
function freeBlock(wb: Workbook): number {
  const used = wb.pkg
    .names()
    .filter((n) => /\.vml$/i.test(n))
    .flatMap((n) => {
      const text = wb.pkg.text(n);
      return [
        ...blocksOf(text),
        ...shapeIds(text).map((id) => Math.floor(id / BLOCK)),
      ];
    });
  return Math.max(0, ...used) + 1;
}

/** A free shape number for this drawing, and its text with the block of it. */
function nextShape(wb: Workbook, text: string): { id: number; text: string } {
  const used = new Set(shapeIds(text));
  const blocks = blocksOf(text);
  for (const block of blocks) {
    const first = block * BLOCK + 1;
    const end = (block + 1) * BLOCK;
    const own = [...used].filter((id) => id >= first && id < end);
    const after = Math.max(first - 1, ...own) + 1;
    if (after < end) return { id: after, text };
    for (let id = first; id < end; id++) if (!used.has(id)) return { id, text };
  }
  // No idmap: nothing to stay inside of.
  if (blocks.length === 0 && used.size > 0)
    return { id: Math.max(...used) + 1, text };
  const block = freeBlock(wb);
  return {
    id: block * BLOCK + 1,
    text: text.replace(
      IDMAP,
      (_, open: string, list: string) => `${open}${list},${block}`,
    ),
  };
}

/** The drawing with `xml` at the end of its root; it need not be well-formed XML. */
function addShapes(text: string, xml: string): string | null {
  try {
    return splice(text, [appendTo(parseXml(text), xml)]);
  } catch {
    const end = [...text.matchAll(/<\/xml\s*>/g)].pop();
    return end === undefined
      ? null
      : text.slice(0, end.index) + xml + text.slice(end.index);
  }
}

function newDrawing(wb: Workbook, path: string, sheet: Worksheet): string {
  const dir = wb.path.slice(0, wb.path.lastIndexOf("/") + 1);
  const made = wb.pkg.addPart(
    path,
    (n) => `${dir}drawings/vmlDrawing${n}.vml`,
    "vmlDrawing",
    VML_TYPE,
    `<xml ${NS}><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${freeBlock(wb)}"/></o:shapelayout>${SHAPE_TYPE}</xml>`,
  );
  const old = sheet.frame.child("legacyDrawing");
  if (old) sheet.remove([old]);
  sheet.insertBlock(
    "legacyDrawing",
    `<${sheet.prefix}legacyDrawing xmlns:r="${REL_NS}" r:id="${made.id}"/>`,
  );
  return made.path;
}

export function writeBox(
  wb: Workbook,
  path: string,
  sheet: Worksheet,
  row: number,
  col: number,
  box: Box | undefined,
): void {
  const drawing = drawingOf(wb, path, sheet) ?? newDrawing(wb, path, sheet);
  const { id, text } = nextShape(wb, wb.pkg.text(drawing));
  const anchor = [...(box?.anchor ?? [col, 15, 0, 2, col + 2, 15, 4, 4])];
  for (const i of [2, 6])
    anchor[i] = Math.max(0, (anchor[i] as number) + row - 1);
  const style = box?.style ?? "position:absolute;visibility:hidden";
  const fill = escape(box?.fill ?? "#ffffe1");
  // A box without a fill of its own stays without one.
  const own = box && box.fill === undefined ? "" : `fillcolor="${fill}"`;
  const type = text.includes("_x0000_t202") ? "" : SHAPE_TYPE;
  const shape = `<v:shape ${NS} id="_x0000_s${id}" type="#_x0000_t202" style="${escape(style)}" ${own} o:insetmode="auto"><v:fill color2="${fill}"/><v:shadow color="black" obscured="t"/><v:path o:connecttype="none"/><v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox><x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${anchor.join(", ")}</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>${row - 1}</x:Row><x:Column>${col - 1}</x:Column>${box?.visible ? "<x:Visible/>" : ""}</x:ClientData></v:shape>`;
  const next = addShapes(text, type + shape);
  if (next !== null) wb.pkg.setText(drawing, next);
}
