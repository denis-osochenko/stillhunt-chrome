import { describe, expect, it } from "vitest";
import {
  changed,
  DATA,
  refused,
  tail,
  type LineOpts,
  type Op,
} from "@@/test/fakes/excel/line-book";

const part = (path: string, data: string, type = "application/xml") => ({
  path,
  data,
  type,
});
const refs = (xml: string): string[] =>
  [...xml.matchAll(/ ref="([^"]+)"/g)].map((m) => m[1] as string);

describe("a table without a header row", () => {
  const TABLE = "xl/tables/table1.xml";
  const table = (filter: boolean, ref = "A2:B5"): LineOpts => ({
    data: {
      after: `<tableParts count="1"><tablePart r:id="rId1"/></tableParts>`,
      rels: [{ id: "rId1", kind: "table", target: "../tables/table1.xml" }],
    },
    book: {
      parts: [
        part(
          TABLE,
          `<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="T" displayName="T" ref="${ref}" headerRowCount="0">${filter ? `<autoFilter ref="${ref}"/>` : ""}<tableColumns count="2"><tableColumn id="1" name="x"/><tableColumn id="2" name="y"/></tableColumns></table>`,
          "application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml",
        ),
      ],
    },
  });

  describe.each([
    ["without a filter", false],
    ["with a filter", true],
  ])("%s", (_, filter) => {
    it.each<[string, Op, number, string]>([
      ["its first row goes", "delete", 2, "A2:B4"],
      ["its last row goes", "delete", 5, "A2:B4"],
      ["a row is inserted at its first", "insert", 2, "A3:B6"],
      ["a row is inserted inside", "insert", 3, "A2:B6"],
    ])("%s", async (_, op, row, ref) => {
      const xml = (await changed(op, row, table(filter)))(TABLE);
      expect(refs(xml)).toEqual(filter ? [ref, ref] : [ref]);
      expect(xml).toContain("<tableColumns");
    });

    it("keeps its only row", async () => {
      expect(await refused("delete", 3, table(filter, "A3:B3"))).toBe(
        "a table with no other row",
      );
    });
  });
});

describe("the page fields above a pivot table", () => {
  const pivot: LineOpts = {
    data: {
      rels: [
        { id: "rId1", kind: "pivotTable", target: "../pivotTables/p.xml" },
      ],
    },
    book: {
      parts: [
        part(
          "xl/pivotTables/p.xml",
          `<pivotTableDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><location ref="A6:B8" rowPageCount="2" colPageCount="1"/></pivotTableDefinition>`,
        ),
      ],
    },
  };
  const WHAT = "a pivot table that the row runs through";

  it("belong to it: a row through them or the blank one is refused", async () => {
    for (const row of [3, 4, 5]) {
      expect(await refused("delete", row, pivot)).toBe(WHAT);
    }
    expect(await refused("insert", 4, pivot)).toBe(WHAT);
    expect(await refused("insert", 5, pivot)).toBe(WHAT);
  });

  it("move with it, with their room", async () => {
    const at = async (op: Op, row: number): Promise<string[]> =>
      refs((await changed(op, row, pivot))("xl/pivotTables/p.xml"));
    expect(await at("delete", 2)).toEqual(["A5:B7"]);
    expect(await at("insert", 3)).toEqual(["A7:B9"]);
  });
});

describe("page breaks", () => {
  it("two that come together are one", async () => {
    const get = await changed("delete", 3, {
      data: {
        after: `<rowBreaks count="3" manualBreakCount="3"><brk id="2" man="1"/><brk id="3" man="1"/><brk id="5" man="1"/></rowBreaks>`,
      },
    });
    expect(tail(get(DATA))).toBe(
      `<rowBreaks count="2" manualBreakCount="2"><brk id="2" man="1"/><brk id="4" man="1"/></rowBreaks>`,
    );
  });
});

describe("sparklines", () => {
  it("a date axis goes with the dates", async () => {
    const group = (axis: string, dates: string): string =>
      `<extLst><ext uri="u"><x14:sparklineGroups><x14:sparklineGroup${axis}>${dates}<x14:sparklines><x14:sparkline><xm:f>Data!A5:B5</xm:f><xm:sqref>C5</xm:sqref></x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>`;
    const get = await changed("delete", 3, {
      data: {
        after: group(` dateAxis="1"`, "<xm:f>Data!A3:B3</xm:f>"),
      },
    });
    expect(tail(get(DATA))).toBe(
      group("", "").replace("A5:B5", "A4:B4").replace("C5", "C4"),
    );
  });
});

describe("custom views", () => {
  const view = (inner: string, attrs = ""): LineOpts => ({
    data: {
      after: `<customSheetViews><customSheetView guid="{1}"${attrs}>${inner}</customSheetView></customSheetViews>`,
    },
  });

  it("their selection, split, breaks and filter move", async () => {
    const at = (top: string, cell: string, brk: number, ref: string): string =>
      `<pane ySplit="1" topLeftCell="${top}" state="frozen"/><selection activeCell="${cell}" sqref="${cell}"/><rowBreaks count="1" manualBreakCount="1"><brk id="${brk}" man="1"/></rowBreaks><autoFilter ref="${ref}"/>`;
    const get = await changed(
      "delete",
      3,
      view(at("A5", "B6", 5, "A2:B6"), ` topLeftCell="A4"`),
    );
    expect(tail(get(DATA))).toContain(
      `topLeftCell="A3">${at("A4", "B5", 4, "A2:B5")}</customSheetView>`,
    );
  });

  it("a filter goes with its header, the split with its frozen row", async () => {
    const get = await changed(
      "delete",
      1,
      view(
        `<pane ySplit="1" topLeftCell="A2" state="frozen"/><autoFilter ref="A1:B6"/>`,
      ),
    );
    expect(tail(get(DATA))).toContain(
      `<customSheetView guid="{1}"></customSheetView>`,
    );
  });
});
