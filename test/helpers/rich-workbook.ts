// A tracker tab with one of everything that refers to its rows (excel LLD §9.1).
import {
  miniXlsx,
  relsXml,
  sheetXml,
  type Parts,
  type TestCell,
  type WorkbookSpec,
} from "./workbook";

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const C = "http://schemas.openxmlformats.org/drawingml/2006/chart";

export const comments = (refs: string[]): string =>
  `<comments xmlns="${NS}"><authors><author>Ann</author></authors><commentList>${refs
    .map(
      (r) =>
        `<comment ref="${r}" authorId="0"><text><t>on ${r}</t></text></comment>`,
    )
    .join("")}</commentList></comments>`;

export const vml = (rows: number[]): string =>
  `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:x="urn:schemas-microsoft-com:office:excel">${rows
    .map(
      (r) =>
        `<v:shape id="s${r}"><x:ClientData ObjectType="Note"><x:Anchor>1, 15, ${r - 1}, 2, 3, 15, ${r + 2}, 16</x:Anchor><x:Row>${r - 1}</x:Row><x:Column>0</x:Column></x:ClientData></v:shape>`,
    )
    .join("")}</xml>`;

export const chart = (refs: string[]): string =>
  `<c:chartSpace xmlns:c="${C}"><c:chart>${refs
    .map(
      (r) =>
        `<c:ser><c:val><c:numRef><c:f>${r}</c:f></c:numRef></c:val></c:ser>`,
    )
    .join("")}</c:chart></c:chartSpace>`;

export interface Rich {
  /** Main tab rows, header first. */
  rows: TestCell[][] | string;
  /** XML after `sheetData` of the main tab. */
  after?: string;
  /** Other tabs. */
  others?: Record<string, string>;
  names?: string;
  comments?: string[];
  threaded?: string[];
  chart?: string[];
  table?: { ref: string; totals?: boolean };
  pivot?: string;
  links?: string[];
  extra?: Parts;
  types?: Record<string, string>;
}

/** The workbook spec of a `Tracker` tab with the parts asked for. */
export function richSpec(rich: Rich): WorkbookSpec {
  const rels: [string, string, string, string?][] = [];
  const extra: Parts = { ...rich.extra };
  const types: Record<string, string> = { ...rich.types };
  const part = (
    name: string,
    type: string,
    xml: string,
    contentType: string,
  ) => {
    extra[name] = xml;
    types[name] = contentType;
    rels.push([`r${rels.length + 1}`, type, `/${name}`]);
  };
  if (rich.comments) {
    part(
      "xl/comments1.xml",
      "comments",
      comments(rich.comments),
      `${TYPE}.comments+xml`,
    );
    extra["xl/drawings/vmlDrawing1.vml"] = vml(
      rich.comments.map((r) => Number(r.slice(1))),
    );
    rels.push(["rv", "vmlDrawing", "../drawings/vmlDrawing1.vml"]);
  }
  if (rich.threaded)
    part(
      "xl/threadedComments/threadedComment1.xml",
      "http://schemas.microsoft.com/office/2017/10/relationships/threadedComment",
      `<ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments">${rich.threaded
        .map((r, i) => `<threadedComment ref="${r}" id="{${i}}"/>`)
        .join("")}</ThreadedComments>`,
      "application/vnd.ms-excel.threadedcomments+xml",
    );
  if (rich.table)
    part(
      "xl/tables/table1.xml",
      "table",
      `<table xmlns="${NS}" id="1" name="T" displayName="T" ref="${rich.table.ref}"${rich.table.totals ? ' totalsRowCount="1"' : ""}><autoFilter ref="${rich.table.ref}"/><tableColumns count="1"><tableColumn id="1" name="Company"/></tableColumns></table>`,
      `${TYPE}.table+xml`,
    );
  if (rich.chart) {
    extra["xl/drawings/drawing1.xml"] = "<wsDr/>";
    types["xl/drawings/drawing1.xml"] =
      "application/vnd.openxmlformats-officedocument.drawing+xml";
    extra["xl/drawings/_rels/drawing1.xml.rels"] = relsXml([
      ["rId1", "chart", "../charts/chart1.xml"],
    ]);
    extra["xl/charts/chart1.xml"] = chart(rich.chart);
    types["xl/charts/chart1.xml"] =
      "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";
    rels.push(["rd", "drawing", "../drawings/drawing1.xml"]);
  }
  const book: [string, string, string][] = [];
  if (rich.pivot) {
    const name = "xl/pivotCache/pivotCacheDefinition1.xml";
    extra[name] =
      `<pivotCacheDefinition xmlns="${NS}"><cacheSource type="worksheet"><worksheetSource ref="${rich.pivot}" sheet="Tracker"/></cacheSource></pivotCacheDefinition>`;
    types[name] = `${TYPE}.pivotCacheDefinition+xml`;
    book.push(["rIdPivot", "pivotCacheDefinition", `/${name}`]);
  }
  for (const [i, url] of (rich.links ?? []).entries())
    rels.push([`rl${i + 1}`, "hyperlink", url, "External"]);
  if (rels.length > 0)
    extra["xl/worksheets/_rels/sheet1.xml.rels"] = relsXml(rels);
  return {
    sheets: {
      Tracker: sheetXml(rich.rows, rich.after ?? ""),
      ...rich.others,
    },
    names: rich.names,
    extra,
    types,
    rels: book,
  };
}

export const richXlsx = (rich: Rich): Uint8Array => miniXlsx(richSpec(rich));
