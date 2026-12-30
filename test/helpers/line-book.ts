/** Books with a line to copy, and the way there and back, for the tests of `ooxml/line/`. */
import { expect } from "vitest";
import { Package } from "@/backends/excel/ooxml/package";
import { Workbook } from "@/backends/excel/ooxml/workbook";
import { copyLine, pasteLine } from "@/backends/excel/ooxml/line/line-copy";
import {
  makeBook,
  type BookSpec,
  type BookValue,
  type SheetSpec,
} from "@@/test/fakes/excel/make-book";
import { checkXlsx, unzip } from "@@/test/helpers/check-xlsx";

export const MAIN = "xl/worksheets/sheet1.xml";

export const TAB = { path: MAIN };

export const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

export const TC =
  "http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments";

export const TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml";

export const open = async (bytes: Uint8Array): Promise<Workbook> => {
  expect(checkXlsx(bytes)).toEqual([]);
  return new Workbook(await Package.open(bytes));
};

/** A book with one tab `Tracker`: a header, the row under test, and a neighbour. */
export function book(
  cells: BookValue[],
  sheet: Partial<SheetSpec> = {},
  spec: Partial<BookSpec> = {},
): Uint8Array {
  return makeBook({
    sheets: [
      { name: "Tracker", rows: [["Company"], cells, ["Next"]], ...sheet },
    ],
    ...spec,
  });
}

/** The same tab with nothing on row 2: no cells, links, merges or comments. */
export const blank = (spec: Partial<BookSpec> = {}): Uint8Array =>
  book([], {}, spec);

export interface Pasted {
  wb: Workbook;
  xml: (path: string) => string;
  names: string[];
}

export async function paste(
  target: Uint8Array,
  data: string,
  row = 2,
): Promise<Pasted> {
  const wb = await open(target);
  expect(pasteLine(wb, TAB, row, data)).toBe(true);
  wb.commit();
  const out = await wb.pkg.bytes(new Date(2026, 0, 1));
  expect(checkXlsx(out)).toEqual([]);
  const files = unzip(out);
  return {
    wb: await open(out),
    xml: (path) => files.get(path)?.toString("utf8") ?? "",
    names: [...files.keys()],
  };
}

export const copy = async (bytes: Uint8Array, row = 2): Promise<string> =>
  copyLine(await open(bytes), TAB, row);

/** Copy row 2, paste it into `target`, and expect the copy of the result to be the same. */
export async function again(
  source: Uint8Array,
  target: Uint8Array = blank(),
): Promise<Pasted> {
  const data = await copy(source);
  const out = await paste(target, data);
  expect(JSON.parse(copyLine(out.wb, TAB, 2))).toEqual(JSON.parse(data));
  return out;
}

export const cellOf = (xml: string, ref: string): string =>
  new RegExp(`<c r="${ref}"(?:[^>]*/>|[^>]*>.*?</c>)`).exec(xml)?.[0] ?? "";

export const VML = `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="1"/></o:shapelayout><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"/><v:shape id="_x0000_s1025" type="#_x0000_t202" style="position:absolute;width:300pt;height:90pt;visibility:hidden" fillcolor="#ffffcc"><x:ClientData ObjectType="Note"><x:Anchor>2, 15, 0, 2, 4, 15, 5, 4</x:Anchor><x:Row>1</x:Row><x:Column>1</x:Column><x:Visible/></x:ClientData></v:shape><v:shape id="_x0000_s1026" type="#_x0000_t202" style="position:absolute;visibility:hidden"><x:ClientData ObjectType="Note"><x:Anchor>3, 15, 0, 2, 5, 15, 4, 4</x:Anchor><x:Row>1</x:Row><x:Column>2</x:Column></x:ClientData></v:shape></xml>`;

export const PERSON = "{11111111-1111-1111-1111-111111111111}";

export const ROOT = "{22222222-2222-2222-2222-222222222222}";

export const REPLY = "{33333333-3333-3333-3333-333333333333}";

export const COMMENTED: [Partial<SheetSpec>, Partial<BookSpec>] = [
  {
    after: `<legacyDrawing r:id="rId1"/>`,
    rels: [
      { id: "rId1", kind: "vmlDrawing", target: "../drawings/vmlDrawing1.vml" },
      { id: "rId2", kind: "comments", target: "../comments1.xml" },
      {
        id: "rId3",
        kind: "threadedComment",
        target: "../threadedComments/threadedComment1.xml",
      },
    ],
  },
  {
    parts: [
      { path: "xl/drawings/vmlDrawing1.vml", data: VML },
      {
        path: "xl/comments1.xml",
        type: `${TYPE}.comments+xml`,
        data: `<comments xmlns="${NS}"><authors><author>me</author><author>tc=${ROOT}</author></authors><commentList><comment ref="B2" authorId="1"><text><r><rPr><b/><sz val="9"/></rPr><t>on &lt;Acme&gt;</t></r></text></comment><comment ref="C2" authorId="0"><text><t>a note</t></text></comment><comment ref="A3" authorId="0"><text><t>next row</t></text></comment></commentList></comments>`,
      },
      {
        path: "xl/threadedComments/threadedComment1.xml",
        type: "application/vnd.ms-excel.threadedcomments+xml",
        data: `<ThreadedComments xmlns="${TC}"><threadedComment ref="B2" dT="2026-12-01T10:00:00.00" personId="${PERSON}" id="${ROOT}" done="1"><text>@Ann look</text><mentions><mention mentionpersonId="${PERSON}" mentionId="{44444444-4444-4444-4444-444444444444}" startIndex="0" length="4"/></mentions></threadedComment><threadedComment ref="B2" dT="2026-12-02T10:00:00.00" personId="${PERSON}" id="${REPLY}" parentId="${ROOT}"><text>done</text></threadedComment></ThreadedComments>`,
      },
      {
        path: "xl/persons/person.xml",
        type: "application/vnd.ms-excel.person+xml",
        kind: "person",
        data: `<personList xmlns="${TC}"><person displayName="Ann &amp; Co" id="${PERSON}" userId="ann@example.com" providerId="None"/></personList>`,
      },
    ],
  },
];
