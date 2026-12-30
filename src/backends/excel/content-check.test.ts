import { describe, expect, it } from "vitest";
import {
  makeBook,
  type BookSpec,
  type SheetSpec,
} from "@@/test/fakes/excel/make-book";
import {
  googleDownload,
  trackerBook,
  trackerSpec,
  type TrackerOptions,
} from "@@/test/fakes/excel/tracker-book";
import { Book } from "./book";
import { checkContent } from "./content-check";
import { OoxmlError } from "./ooxml/error";
import { newTrackerBytes } from "./template";

/** What the file is refused for; it is unchanged either way. Four jobs, in rows 2 to 5. */
async function check(o: TrackerOptions | Uint8Array): Promise<string> {
  const book = await Book.open(o instanceof Uint8Array ? o : trackerBook(o));
  try {
    checkContent(book);
    return "accepted";
  } catch (e) {
    if (!(e instanceof OoxmlError) || e.kind !== "unsupported") throw e;
    return e.what ?? "";
  } finally {
    expect(book.changed).toBe(false);
  }
}

const formula = (f: string): TrackerOptions => ({
  tabs: [{ name: "Mine", rows: [[{ f, v: 1 }]] }],
});
const after = (xml: string): TrackerOptions => ({ main: { after: xml } });
const part = (path: string, data: string, kind?: string): TrackerOptions => ({
  book: { parts: [{ path, data, ...(kind ? { kind } : {}) }] },
});
const chart = (f: string) =>
  part(
    "xl/charts/chart1.xml",
    `<c:chartSpace xmlns:c="c"><c:f>${f}</c:f></c:chartSpace>`,
  );
const pivot = (ref: string) =>
  part(
    "xl/pivotCache/p.xml",
    `<pivotCacheDefinition xmlns="x"><cacheSource><worksheetSource ref="${ref}" sheet="Tracker"/></cacheSource></pivotCacheDefinition>`,
  );
const table = (attrs: string): TrackerOptions => ({
  main: {
    after: `<tableParts count="1"><tablePart r:id="rId1"/></tableParts>`,
    rels: [{ id: "rId1", kind: "table", target: "../tables/table1.xml" }],
  },
  book: {
    parts: [
      {
        path: "xl/tables/table1.xml",
        data: `<table xmlns="x" id="1" name="T" ${attrs}/>`,
      },
    ],
  },
});
const array = (ref: string): TrackerOptions => ({
  extra: [
    {
      name: "X",
      cell: (r) => (r === 2 ? { f: `<f t="array" ref="${ref}">A2</f>` } : null),
    },
  ],
});
const name = (f: string): TrackerOptions => ({
  book: { names: `<definedName name="n">${f}</definedName>` },
});
/** A part hanging on a tab of the user's, or on the main tab. */
const onTab = (
  kind: string,
  path: string,
  data: string,
  main = false,
): TrackerOptions => {
  const tab: Partial<SheetSpec> = {
    rels: [{ id: "rId1", kind, target: `../${path}` }],
  };
  const book: Partial<BookSpec> = { parts: [{ path: `xl/${path}`, data }] };
  return main
    ? { main: tab, book }
    : { tabs: [{ name: "Mine", rows: [["x"]], ...tab }], book };
};
const control = (link: string, main = false) =>
  onTab(
    "ctrlProp",
    "ctrlProps/c1.xml",
    `<formControlPr xmlns="x" objectType="CheckBox" fmlaLink="${link}"/>`,
    main,
  );
const vml = (link: string) =>
  onTab(
    "vmlDrawing",
    "drawings/v1.vml",
    `<xml xmlns:x="x"><x:ClientData ObjectType="Drop"><x:FmlaRange>${link}</x:FmlaRange></x:ClientData><br></xml>`,
  );
const ext = (xml: string) =>
  after(`<extLst><ext uri="u">${xml}</ext></extLst>`);
const scenario = (r: string) =>
  after(
    `<scenarios><scenario name="s"><inputCells r="${r}" val="1"/></scenario></scenarios>`,
  );
const shape = (textlink: string, text = "") =>
  part(
    "xl/drawings/d.xml",
    `<xdr:wsDr xmlns:xdr="x" xmlns:a="a"><xdr:sp textlink="${textlink}"><a:t>${text}</a:t></xdr:sp></xdr:wsDr>`,
  );
/** A drawing that hangs on a tab, with its own relationships. */
const drawing = (data: string, main: boolean, link = ""): TrackerOptions => {
  const o = onTab(
    "drawing",
    "drawings/d1.xml",
    `<xdr:wsDr xmlns:xdr="x" xmlns:a14="y">${data}</xdr:wsDr>`,
    main,
  );
  o.book?.parts?.push({
    path: "xl/drawings/_rels/d1.xml.rels",
    data: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${link}</Relationships>`,
  });
  return o;
};
const shapeLink = (target: string, mode = "") =>
  drawing(
    "",
    false,
    `<Relationship Id="rId1" Type="r/hyperlink" Target="${target}" ${mode}/>`,
  );
/** A link of a cell of the main tab. */
const cellLink = (target: string, attrs = ""): TrackerOptions => ({
  main: {
    after: `<hyperlinks><hyperlink ref="C4" r:id="rId1" ${attrs}/></hyperlinks>`,
    rels: [{ id: "rId1", kind: "hyperlink", target, external: true }],
  },
});
const consolidated = (ref: string): TrackerOptions => ({
  tabs: [
    {
      name: "Mine",
      after: `<dataConsolidate><dataRefs count="1"><dataRef ref="${ref}" sheet="Tracker"/></dataRefs></dataConsolidate>`,
    },
  ],
});

const FORMULA = "a formula that covers only some of the jobs";
const TABLE = "a table that covers only some of the jobs";
const CONTROL = "a scenario or form control tied to a job";
const UNKNOWN = "content that points at the jobs in a way it doesn't know";

/** What, the refused file, its near miss. */
const ROWS: [string, TrackerOptions, TrackerOptions][] = [
  [FORMULA, formula("SUM(Tracker!A2:A4)"), formula("SUM(Tracker!A2:A5)")],
  [FORMULA, name("Tracker!$A$1:$H$3"), name("Tracker!$A$1:$H$90")],
  [
    "a chart that covers only some of the jobs",
    chart("Tracker!$A$2:$A$4"),
    chart("Tracker!$A$2:$A$5"),
  ],
  [TABLE, pivot("A1:H4"), pivot("A1:H5")],
  [TABLE, table(`ref="A1:H4"`), table(`ref="A1:H5"`)],
  [
    TABLE,
    after(`<autoFilter ref="A3:H5"/>`),
    after(`<autoFilter ref="A1:H3"/>`),
  ],
  [
    "cells merged across several jobs",
    after(`<mergeCells><mergeCell ref="G2:H3"/></mergeCells>`),
    after(
      `<mergeCells><mergeCell ref="G2:H2"/><mergeCell ref="A7:B9"/></mergeCells>`,
    ),
  ],
  ["a formula that fills several jobs", array("I2:I4"), array("I2:K2")],
  [
    "a formula across several tabs",
    formula("SUM(Tracker:Statuses!A3)"),
    formula("SUM(Statuses:Settings!A3)"),
  ],
  [
    "a table with a totals row",
    table(`ref="A1:H6" totalsRowCount="1"`),
    table(`ref="A1:H6" totalsRowCount="0"`),
  ],
  [CONTROL, scenario("G3"), scenario("G9")],
  [CONTROL, consolidated("A1:B5"), consolidated("A8:B9")],
  [CONTROL, control("Tracker!$J$2"), control("$J$2")],
  [CONTROL, control("$J$2", true), control("$J$1", true)],
  [CONTROL, vml("Tracker!$A$2:$A$5"), vml("Tracker!$A$1:$A$99")],
  [
    CONTROL,
    after(
      `<controls><control><controlPr linkedCell="J3"/></control></controls>`,
    ),
    after(
      `<controls><control><controlPr linkedCell="Mine!J3"/></control></controls>`,
    ),
  ],
  [
    "a digital signature",
    part("_xmlsignatures/sig1.xml", "<Signature/>"),
    part("customXml/item1.xml", "<a>Tracker!A2</a>"),
  ],
  [
    UNKNOWN,
    part("xl/new/thing.xml", `<thing at="'Tracker'!A2"/>`),
    part("xl/new/thing.xml", `<thing at="Tracker!A1" b="Mine!A2"/>`),
  ],
  [
    UNKNOWN,
    shape("Tracker!$A$2"),
    shape("Statuses!$A$2", "Look at Tracker!A2"),
  ],
  [
    UNKNOWN,
    ext(
      `<x14:ignoredErrors><x14:ignoredError><xm:sqref>A3</xm:sqref></x14:ignoredError></x14:ignoredErrors>`,
    ),
    ext(`<x14:slicerList><x14:slicer r:id="rId9"/></x14:slicerList>`),
  ],
  [
    UNKNOWN,
    drawing(`<xdr:sp textlink="$A$3"/>`, true),
    drawing(`<xdr:sp textlink="$A$1"/>`, true),
  ],
  [
    UNKNOWN,
    drawing(`<xdr:pic><a14:cameraTool cellRange="$A$1:$C$3"/></xdr:pic>`, true),
    drawing(
      `<xdr:pic><a14:cameraTool cellRange="$A$1:$C$3"/></xdr:pic>`,
      false,
    ),
  ],
  [UNKNOWN, shapeLink("#Tracker!A3"), shapeLink("#Tracker!A1")],
  [
    UNKNOWN,
    shapeLink("#'Tracker'!A3", `TargetMode="External"`),
    shapeLink("https://a.example/#Tracker!A3", `TargetMode="External"`),
  ],
  [UNKNOWN, cellLink("#Tracker!A3"), cellLink("#Statuses!A3")],
  [UNKNOWN, cellLink("#%54racker!A3"), cellLink("#100%")],
  [
    UNKNOWN,
    cellLink("#A3"),
    cellLink("https://a.example/", `location="t3:t4"`),
  ],
  [
    "a chart that covers only some of the jobs",
    part(
      "xl/charts/chart1.xml",
      `<c:chartSpace xmlns:c="c" xmlns:c15="d"><c15:sqref>Tracker!$A$2:$A$4</c15:sqref></c:chartSpace>`,
    ),
    part(
      "xl/charts/chart1.xml",
      `<c:chartSpace xmlns:c="c" xmlns:c15="d"><c15:sqref>Tracker!$A$2:$A$5</c15:sqref></c:chartSpace>`,
    ),
  ],
];

describe("checkContent", () => {
  it.each(ROWS.map((r, i) => [i, ...r] as const))(
    "%i: %s",
    async (_, what, refused, accepted) => {
      expect(await check(refused)).toBe(what);
      expect(await check(accepted)).toBe("accepted");
    },
  );

  it("accepts plain trackers", async () => {
    expect(await check({})).toBe("accepted");
    expect(await check({ jobs: [] })).toBe("accepted");
    expect(await check(googleDownload())).toBe("accepted");
    expect(await check(await newTrackerBytes("single"))).toBe("accepted");
  });

  it.each<[string, (ref: string) => TrackerOptions]>([
    ["a cell", (f) => formula(`<f>SUM(${f})</f>`)],
    [
      "a colour rule",
      (f) => ({
        tabs: [
          {
            name: "Mine",
            rows: [["x"]],
            after: `<conditionalFormatting sqref="A1"><cfRule type="expression" priority="1"><formula>SUM(${f})&gt;1</formula></cfRule></conditionalFormatting>`,
          },
        ],
      }),
    ],
    ["a name", (f) => name(`SUM(${f})`)],
    ["a part nobody knows", (f) => part("xl/new/t.xml", `<t2 at="${f}"/>`)],
  ])(
    "%s: a reference across tabs that has the main tab between its ends",
    async (_, place) => {
      const among = (f: string): Uint8Array => {
        const spec = trackerSpec(place(f));
        spec.sheets.unshift({ name: "First", rows: [["x"]] });
        spec.sheets.push({ name: "My last > one", rows: [["x"]] });
        return makeBook(spec);
      };
      const TABS = "a formula across several tabs";
      expect(await check(among("First:Settings!A5"))).toBe(TABS);
      expect(await check(among("'First:My last > one'!A5"))).toBe(TABS);
      expect(
        await check(among("&apos;First:My last &gt; one&apos;!A2:A3")),
      ).toBe(TABS);
      expect(await check(among("First:Settings!A1"))).toBe("accepted");
      expect(await check(among("Statuses:Settings!A5"))).toBe("accepted");
    },
  );

  it("finds a tab whose name needs quotes and escapes", async () => {
    const o = (f: string): TrackerOptions => ({
      ...formula(f),
      main: { name: "Tom's R&D" },
    });
    expect(await check(o("SUM('Tom''s R&D'!A2:A3)"))).toBe(FORMULA);
    expect(await check(o("SUM('Tom''s R&D'!A2:A5)"))).toBe("accepted");
  });

  describe("a reserved name that no side tab can have", () => {
    const SIDES = ["Statuses", "Categories", "Settings"] as const;

    it.each([...SIDES, "sETTINGS"])(
      "the job list in a tab named %s",
      async (name) => {
        const canonical = SIDES.find(
          (t) => t.toLowerCase() === name.toLowerCase(),
        );
        expect(await check({ main: { name }, without: [...SIDES] })).toBe(
          `a job list in a tab named “${canonical}”`,
        );
      },
    );

    it.each(SIDES)("a chart sheet named %s", async (name) => {
      const spec = trackerSpec({ without: [...SIDES] });
      spec.sheets.push({ name: name.toUpperCase(), kind: "chartsheet" });
      expect(await check(makeBook(spec))).toBe(
        `a chart or dialog in a tab named “${name}”`,
      );
    });

    it("is accepted on a chart sheet beside the side tab itself", async () => {
      const spec = trackerSpec();
      spec.sheets.push({ name: "Settings ", kind: "chartsheet" });
      expect(await check(makeBook(spec))).toBe("accepted");
    });
  });
});
