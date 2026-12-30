import { describe, expect, it } from "vitest";
import { checkXlsx, unzip } from "@@/test/helpers/check-xlsx";
import {
  MAIN,
  TAB,
  open,
  book,
  blank,
  paste,
  copy,
  again,
  ROOT,
  REPLY,
  COMMENTED,
} from "@@/test/helpers/line-book";
import { Package } from "../package";
import { copyLine, pasteLine } from "./line-copy";

describe("a line: comments", () => {
  it("notes, threads, replies and persons, with the parts made anew", async () => {
    const out = await again(book(["a", "b"], ...COMMENTED));
    const find = (part: RegExp): string =>
      out.xml(out.names.find((n) => part.test(n)) ?? "");
    const comments = find(/comments\d*\.xml$/);
    expect(comments).toContain("on &lt;Acme&gt;");
    expect(comments).toContain("a note");
    expect(comments).not.toContain("next row");
    const threads = find(/threadedComment\d+\.xml$/);
    expect(threads).toContain(`id="${REPLY}" parentId="${ROOT}"`);
    expect(threads).toContain(`done="1"`);
    expect(find(/person\d*\.xml$/)).toContain(`displayName="Ann &amp; Co"`);
    const vml = find(/\.vml$/);
    expect(vml).toContain("width:300pt");
    expect(vml).toContain(`fillcolor="#ffffcc"`);
    expect(vml).toContain("<x:Anchor>2, 15, 0, 2, 4, 15, 5, 4</x:Anchor>");
    expect(vml.match(/<x:Row>1<\/x:Row>/g)).toHaveLength(2);
    expect(out.xml(MAIN)).toMatch(/<legacyDrawing [^>]*r:id="rId\d+"\/>/);
  });

  it("into the parts that are there, with the box moved to the row", async () => {
    const data = await copy(book(["a", "b"], ...COMMENTED));
    const target = blank();
    const first = await paste(target, data, 2);
    const wb = first.wb;
    expect(pasteLine(wb, TAB, 7, data)).toBe(true);
    wb.commit();
    const bytes = await wb.pkg.bytes(new Date(2026, 0, 1));
    expect(checkXlsx(bytes)).toEqual([]);
    const files = unzip(bytes);
    const all = [...files.keys()];
    expect(all.filter((n) => /comments\d*\.xml$/i.test(n))).toHaveLength(1);
    expect(all.filter((n) => /person\d*\.xml$/.test(n))).toHaveLength(1);
    const vml = files
      .get(all.find((n) => n.endsWith(".vml")) ?? "")
      ?.toString();
    expect(vml).toContain("<x:Anchor>2, 15, 5, 2, 4, 15, 10, 4</x:Anchor>");
    const ids = [...(vml ?? "").matchAll(/id="(_x0000_s\d+)"/g)].map(
      (m) => m[1],
    );
    expect(new Set(ids).size).toBe(4);
    const threads = files
      .get(all.find((n) => /threadedComment\d+\.xml$/.test(n)) ?? "")
      ?.toString();
    const threadIds = [...(threads ?? "").matchAll(/ id="([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(new Set(threadIds).size).toBe(4);
    const roots = [...(threads ?? "").matchAll(/parentId="([^"]+)"/g)];
    expect(threadIds).toContain(roots[1]?.[1]);
    expect(roots[1]?.[1]).not.toBe(ROOT);
  });

  it("a cell that has a comment keeps it", async () => {
    const data = await copy(book(["a", "b"], ...COMMENTED));
    const out = await paste(book([], ...COMMENTED), data);
    expect(out.xml("xl/comments1.xml").match(/ref="B2"/g)).toHaveLength(1);
    expect(
      out.xml("xl/drawings/vmlDrawing1.vml").match(/<v:shape /g),
    ).toHaveLength(2);
  });
});

/** What Remove does to row 2 itself: its cells and whatever hangs on them alone are gone. */
async function clearRow(bytes: Uint8Array): Promise<Uint8Array> {
  const pkg = await Package.open(bytes);
  const drop = (part: RegExp, what: RegExp): void => {
    for (const name of pkg.names().filter((n) => part.test(n)))
      pkg.setText(name, pkg.text(name).replace(what, ""));
  };
  drop(/sheet1\.xml$/, /<row r="2".*?<\/row>/g);
  drop(/comments1\.xml$/, /<comment ref="[A-Z]+2".*?<\/comment>/g);
  drop(
    /threadedComment1\.xml$/,
    /<threadedComment ref="[A-Z]+2".*?<\/threadedComment>/g,
  );
  drop(
    /\.vml$/,
    /<v:shape [^>]*>(?:(?!<\/v:shape>).)*<x:Row>1<\/x:Row>.*?<\/v:shape>/g,
  );
  return pkg.bytes(new Date(2026, 0, 1));
}

describe("a line: back into the file it left", () => {
  it("is the same line, with the parts and persons that are there", async () => {
    const source = book(["a", "b"], ...COMMENTED);
    const cleared = await clearRow(source);
    expect(await copy(cleared)).not.toContain("a note");
    const out = await again(source, cleared);
    const count = (part: RegExp): number =>
      out.names.filter((n) => part.test(n)).length;
    expect(count(/comments1\.xml$/)).toBe(1);
    expect(count(/threadedComment\d+\.xml$/)).toBe(1);
    expect(count(/person\d*\.xml$/)).toBe(1);
    expect(count(/\.vml$/)).toBe(1);
    expect(out.xml("xl/threadedComments/threadedComment1.xml")).toContain(
      `id="${ROOT}"`,
    );
  });
});

describe("a line: what the parts of comments must say", () => {
  const REL17 = "http://schemas.microsoft.com/office/2017/10/relationships/";

  it("new parts have their relationship and content types", async () => {
    const out = await again(book(["a", "b"], ...COMMENTED));
    expect(out.xml("xl/_rels/workbook.xml.rels")).toContain(
      `Type="${REL17}person"`,
    );
    expect(out.xml("xl/worksheets/_rels/sheet1.xml.rels")).toContain(
      `Type="${REL17}threadedComment"`,
    );
    const types = out.xml("[Content_Types].xml");
    expect(types).toContain(
      `PartName="/xl/persons/person.xml" ContentType="application/vnd.ms-excel.person+xml"`,
    );
    expect(types).toContain(
      `PartName="/xl/threadedComments/threadedComment1.xml" ContentType="application/vnd.ms-excel.threadedcomments+xml"`,
    );
  });

  it("text that looks like an escape, and a control character, stay", async () => {
    const odd = "_x005F_x0041_ _x0001_";
    const [sheet, spec] = COMMENTED;
    const source = book(
      [{ raw: { t: "inlineStr", inner: `<is><t>${odd}</t></is>` } }, "b"],
      sheet,
      {
        parts: spec.parts?.map((p) => ({
          ...p,
          data: String(p.data).replace("<text>done<", `<text>${odd}<`),
        })),
      },
    );
    const data = await copy(source);
    expect(data).toContain("_x0041_ \\u0001");
    await again(source);
  });

  it("a replaced thread id is the one the note names", async () => {
    const data = await copy(book(["a", "b"], ...COMMENTED));
    const first = await paste(blank(), data);
    expect(pasteLine(first.wb, TAB, 7, data)).toBe(true);
    first.wb.commit();
    const out = await open(await first.wb.pkg.bytes(new Date(2026, 0, 1)));
    const second = JSON.parse(copyLine(out, TAB, 7)) as {
      notes: { col: number; author: string }[];
      threads: { comments: { id: string }[] }[];
    };
    const id = second.threads[0]?.comments[0]?.id;
    expect(id).not.toBe(ROOT);
    expect(second.notes[0]?.author).toBe(`tc=${id}`);
  });

  it("a person without a name gets one", async () => {
    const [sheet, spec] = COMMENTED;
    const source = book(["a", "b"], sheet, {
      parts: spec.parts?.filter((p) => !p.path.includes("person")),
    });
    const out = await paste(blank(), await copy(source));
    expect(out.xml("xl/persons/person.xml")).toContain(`displayName="Unknown"`);
  });
});

describe("a line: the drawing of the note boxes", () => {
  const drawing = (shapes: string, end = "</xml>"): Uint8Array =>
    book(
      [],
      {
        after: `<legacyDrawing r:id="rId1"/>`,
        rels: [
          {
            id: "rId1",
            kind: "vmlDrawing",
            target: "../drawings/vmlDrawing1.vml",
          },
        ],
      },
      {
        parts: [
          {
            path: "xl/drawings/vmlDrawing1.vml",
            data: `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="1"/></o:shapelayout>${shapes}${end}`,
          },
          {
            path: "xl/drawings/vmlDrawing2.vml",
            data: `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="2"/></o:shapelayout></xml>`,
          },
        ],
      },
    );
  const shape = (id: number): string => `<v:shape id="_x0000_s${id}"/>`;
  const pasted = async (target: Uint8Array): Promise<string> => {
    const data = await copy(book(["a", "b"], ...COMMENTED));
    const out = await paste(target, data);
    return out.xml("xl/drawings/vmlDrawing1.vml");
  };
  const ids = (vml: string): number[] =>
    [...vml.matchAll(/id="_x0000_s(\d+)"/g)].map((m) => Number(m[1]));

  it("a number past the block takes a free one inside it", async () => {
    expect(ids(await pasted(drawing(shape(2047))))).toEqual([2047, 1025, 1026]);
  });

  it("a full block gets a second one that no drawing uses", async () => {
    const full = Array.from({ length: 1023 }, (_, i) => shape(1025 + i)).join(
      "",
    );
    const vml = await pasted(drawing(full));
    expect(vml).toContain(`data="1,3"`);
    expect(ids(vml).slice(-2)).toEqual([3073, 3074]);
  });

  it("takes a box also when the root's end tag has a space", async () => {
    const vml = await pasted(drawing("", "</xml >"));
    expect(vml.match(/ObjectType="Note"/g)).toHaveLength(2);
  });
});
