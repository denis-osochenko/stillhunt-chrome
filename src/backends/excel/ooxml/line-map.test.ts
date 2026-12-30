import { describe, expect, it } from "vitest";
import {
  changed,
  DATA,
  formulas,
  SIDE,
  tail,
  type Op,
} from "@@/test/fakes/excel/line-book";
import {
  COLS,
  dataRows,
  dice,
  reads,
  ROWS,
  rulesXml,
  sample,
  sideRows,
  type Sample,
} from "@@/test/fakes/excel/line-eval";
import { LineMap } from "./line-map";
import { MAX_ROW } from "./refs";

const span = (top: number, bottom = top) => ({ top, bottom });

describe("LineMap", () => {
  it.each<[string, LineMap, [number, number], [number, number] | "gone"]>([
    ["above", LineMap.delete(5), [2, 4], [2, 4]],
    ["below", LineMap.delete(5), [6, 8], [5, 7]],
    ["around", LineMap.delete(5), [2, 8], [2, 7]],
    ["from it", LineMap.delete(5), [5, 8], [5, 7]],
    ["to it", LineMap.delete(5), [2, 5], [2, 4]],
    ["only it", LineMap.delete(5), [5, 5], "gone"],
    ["columns", LineMap.delete(1), [1, MAX_ROW], [1, MAX_ROW]],
    ["to the end", LineMap.delete(5), [8, MAX_ROW], [7, MAX_ROW]],
    ["above an insert", LineMap.insert(5), [2, 4], [2, 4]],
    ["grows", LineMap.insert(5), [2, 8], [2, 9]],
    ["starts at it", LineMap.insert(5), [5, 8], [6, 9]],
    ["ends at it", LineMap.insert(5), [2, 5], [2, 6]],
    ["columns inserted", LineMap.insert(1), [1, MAX_ROW], [1, MAX_ROW]],
  ])("%s", (_, map, [top, bottom], to) => {
    expect(map.mapSpan(span(top, bottom))).toEqual(
      to === "gone" ? to : span(...to),
    );
  });
});

const rule = (sqref: string, priority: number, ...f: string[]): string =>
  `<conditionalFormatting sqref="${sqref}"><cfRule type="expression" priority="${priority}">${f.map((x) => `<formula>${x}</formula>`).join("")}</cfRule></conditionalFormatting>`;

/** The rules of a tab as `sqref priority formulas`. */
const rules = (xml: string): string[] =>
  [
    ...xml.matchAll(
      /<conditionalFormatting sqref="([^"]+)">(.*?)<\/conditionalFormatting>/g,
    ),
  ].map((m) =>
    [
      m[1],
      ...[...(m[2] ?? "").matchAll(/priority="(\d+)"/g)].map((p) => p[1]),
      ...[...(m[2] ?? "").matchAll(/<formula>([^<]*)/g)].map((f) => f[1]),
    ].join(" "),
  );

const after = async (op: Op, row: number, xml: string): Promise<string> =>
  tail((await changed(op, row, { data: { after: xml } }))(DATA));

describe("rules with relative references", () => {
  it.each<[string, Op, number, string, string[]]>([
    [
      "beside the cell: one rule, shorter",
      "delete",
      3,
      rule("A2:B6", 1, "$B2=$A$6"),
      ["A2:B5 1 $B2=$A$5"],
    ],
    [
      "its first row goes",
      "delete",
      2,
      rule("A2:A6", 1, "$B2&gt;0"),
      ["A2:A5 1 $B2&gt;0"],
    ],
    [
      "the row above: the cell below the line loses it",
      "delete",
      3,
      rule("A2:A6", 1, "A2=A1"),
      ["A2 A4:A5 1 A2=A1", "A3 2 A3=#REF!"],
    ],
    [
      "the row above, after an insert: the cell below looks two up",
      "insert",
      4,
      rule("A2:A5", 1, "A2=A1"),
      ["A2:A4 A6 1 A2=A1", "A5 2 A5=A3"],
    ],
    [
      "a count from the first row down",
      "delete",
      2,
      rule("A2:A5", 1, "COUNTIF($A$2:$A2,$A2)"),
      ["A2:A4 1 COUNTIF($A$2:$A2,$A2)"],
    ],
    [
      "exactly this row, from a cell elsewhere",
      "delete",
      3,
      rule("B1:B2", 1, "$A$3=1"),
      ["B1:B2 1 #REF!=1"],
    ],
    [
      "a rule over the row only goes",
      "delete",
      3,
      rule("A3:B3", 1, "A3=1") + rule("A4", 2, "A4=1"),
      ["A3 2 A3=1"],
    ],
    [
      "one that starts at the row moves",
      "insert",
      3,
      rule("A3:A4", 1, "$B3=1"),
      ["A4:A5 1 $B4=1"],
    ],
    [
      "priorities stay in their order when a rule splits",
      "delete",
      3,
      rule("A2:A5", 1, "A2=A1") + rule("B2:B5", 2, "TRUE"),
      ["A2 A4 1 A2=A1", "A3 2 A3=#REF!", "B2:B4 3 TRUE"],
    ],
  ])("%s", async (_, op, row, before, expected) => {
    expect(rules(await after(op, row, before))).toEqual(expected);
  });

  it("the limits of a colour scale and a validation", async () => {
    const xml = await after(
      "delete",
      3,
      `<conditionalFormatting sqref="B2:B6"><cfRule type="colorScale" priority="1"><colorScale><cfvo type="num" val="$B$4"/><cfvo type="max"/><color rgb="FFFFFFFF"/><color rgb="FF000000"/></colorScale></cfRule></conditionalFormatting><dataValidations count="2"><dataValidation type="custom" sqref="A3"><formula1>A3</formula1></dataValidation><dataValidation type="custom" sqref="A4:A6"><formula1>A4&lt;&gt;A3</formula1></dataValidation></dataValidations>`,
    );
    expect(xml).toContain(`val="$B$3"`);
    expect(xml).toContain(
      `<dataValidations count="2"><dataValidation type="custom" sqref="A3"><formula1>A3&lt;&gt;#REF!</formula1></dataValidation><dataValidation type="custom" sqref="A4:A5"><formula1>A4&lt;&gt;A3</formula1></dataValidation></dataValidations>`,
    );
  });

  it("the 2010 forms: the copy of a split rule has an id of its own", async () => {
    const x14 = `<extLst><ext uri="u"><x14:conditionalFormattings><x14:conditionalFormatting xr:uid="{U}" xmlns:xr="r"><x14:cfRule type="expression" priority="1" id="{00000000-0000-0000-0000-000000000001}"><xm:f>A2=A1</xm:f></x14:cfRule><xm:sqref>A2:A5</xm:sqref></x14:conditionalFormatting><x14:conditionalFormatting><x14:cfRule type="expression" priority="2" id="{2}"><xm:f>A3=1</xm:f></x14:cfRule><xm:sqref>A3</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst>`;
    const xml = await after("delete", 3, x14);
    expect([...xml.matchAll(/<xm:sqref>([^<]+)/g)].map((m) => m[1])).toEqual([
      "A2 A4",
      "A3",
    ]);
    expect(xml).toContain("<xm:f>A3=#REF!</xm:f>");
    const ids = [...xml.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(2);
    expect(xml.match(/xr:uid/g)).toHaveLength(1);
    expect(await after("delete", 1, x14.replace("A2=A1", "$A2=1"))).toContain(
      `<xm:sqref>A1:A4</xm:sqref>`,
    );
  });

  it("a rule of another tab reads the same rows, from cells that stay", async () => {
    const get = await changed("delete", 3, {
      side: {
        rows: [["y"]],
        after: rule("A1:A4", 1, "Data!$A2=1"),
      },
    });
    expect(rules(tail(get(SIDE)))).toEqual([
      "A1 1 Data!$A2=1",
      "A2 2 Data!#REF!=1",
      "A3:A4 3 Data!$A3=1",
    ]);
  });

  it("a rule that does not read the tab is left as it is", async () => {
    const own = rule("A1:A4 A5", 1, "A1=1");
    const get = await changed("delete", 3, {
      side: { rows: [["y"]], after: own },
    });
    expect(tail(get(SIDE))).toBe(own);
  });
});

const block = (sqref: string, ...cfRules: string[]): string =>
  `<conditionalFormatting sqref="${sqref}">${cfRules.join("")}</conditionalFormatting>`;
const cf = (priority: number, f: string): string =>
  `<cfRule type="expression" priority="${priority}"><formula>${f}</formula></cfRule>`;

describe("rules over several areas, and several in one block", () => {
  it.each<[string, Op, number, string, string[]]>([
    [
      "the leftmost area goes",
      "delete",
      3,
      rule("A3 B5:B6", 1, "A3=1"),
      ["B4:B5 1 B4=1"],
    ],
    [
      "a split copy is written for its own left column",
      "delete",
      4,
      rule("A2:A3 C5:C6", 1, "A2=A1"),
      ["A2:A3 C5 1 A2=A1", "C4 2 C4=#REF!"],
    ],
  ])("%s", async (_, op, row, before, expected) => {
    expect(rules(await after(op, row, before))).toEqual(expected);
  });

  it("a validation that loses its leftmost area", async () => {
    const xml = await after(
      "delete",
      2,
      `<dataValidations count="1"><dataValidation type="custom" sqref="B2 C5"><formula1>INDIRECT(A2)</formula1></dataValidation></dataValidations>`,
    );
    expect(xml).toContain(
      `sqref="C4"><formula1>INDIRECT(B4)</formula1></dataValidation>`,
    );
  });

  it.each<[Op, number, string]>([
    ["delete", 3, "A2:A5"],
    ["insert", 4, "A2:A7"],
  ])(
    "%s: only the rules whose cells stop reading alike are split",
    async (op, row, whole) => {
      const xml = await after(
        op,
        row,
        block("A2:A6", cf(1, "A2=A1"), cf(2, "$A2=1")),
      );
      const got = rules(xml);
      // The split rule's two copies are 1 and 2 now.
      expect(got.filter((r) => r.includes("$A2=1"))).toEqual([
        `${whole} 3 $A2=1`,
      ]);
      expect(got.length).toBeGreaterThan(2);
    },
  );

  const WHOLE = [
    `<cfRule type="colorScale" priority="2"><colorScale><cfvo type="min"/><cfvo type="max"/><color rgb="FFFFFFFF"/><color rgb="FF000000"/></colorScale></cfRule>`,
    `<cfRule type="dataBar" priority="3"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF000000"/></dataBar></cfRule>`,
    `<cfRule type="iconSet" priority="4"><iconSet><cfvo type="percent" val="0"/><cfvo type="percent" val="50"/></iconSet></cfRule>`,
    `<cfRule type="top10" priority="5" rank="1"/>`,
    `<cfRule type="aboveAverage" priority="6"/>`,
    `<cfRule type="duplicateValues" priority="7"/>`,
    `<cfRule type="uniqueValues" priority="8"/>`,
  ];

  it.each<[Op, string]>([
    ["delete", "A2:A5"],
    ["insert", "A2:A7"],
  ])(
    "%s: a rule that compares the whole range keeps it in one piece",
    async (op, whole) => {
      const xml = await after(op, 4, block("A2:A6", cf(1, "A2=A1"), ...WHOLE));
      const holding = [
        ...xml.matchAll(
          /<conditionalFormatting sqref="([^"]+)">(.*?)<\/conditionalFormatting>/g,
        ),
      ].filter((b) => b[2]?.includes("colorScale"));
      expect(holding.map((b) => b[1])).toEqual([whole]);
      for (const type of WHOLE) {
        const name = /type="(\w+)"/.exec(type)?.[1] ?? "";
        expect(xml.match(new RegExp(`type="${name}"`, "g"))).toHaveLength(1);
        expect(holding[0]?.[2]).toContain(`type="${name}"`);
      }
    },
  );

  it.each<[Op, string]>([
    ["delete", "A2:A5"],
    ["insert", "A2:A7"],
  ])(
    "%s: a comparing rule with a formula of its own stays in one piece too",
    async (op, whole) => {
      // The limit reads the cell above, so the rows beside the line would read otherwise.
      const scale = `<cfRule type="colorScale" priority="1"><colorScale><cfvo type="formula" val="A1"/><cfvo type="max"/><color rgb="FFFFFFFF"/><color rgb="FF000000"/></colorScale></cfRule>`;
      const xml = await after(op, 4, block("A2:A6", scale));
      expect(
        [...xml.matchAll(/<conditionalFormatting sqref="([^"]+)"/g)].map(
          (m) => m[1],
        ),
      ).toEqual([whole]);
      // The formula is the one most of the cells read.
      expect(xml).toContain(`val="A1"`);
    },
  );

  it("the 2010 blocks likewise", async () => {
    const xml = await after(
      "delete",
      3,
      `<extLst><ext uri="u"><x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule type="expression" priority="1" id="{1}"><xm:f>A2=A1</xm:f></x14:cfRule><x14:cfRule type="dataBar" priority="2" id="{2}"/><xm:sqref>A2:A5</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst>`,
    );
    expect(xml.match(/type="dataBar"/g)).toHaveLength(1);
    expect(xml).toMatch(
      /<x14:cfRule type="dataBar" priority="\d" id="\{2\}"\/><xm:sqref>A2:A4<\/xm:sqref>/,
    );
  });

  it("a range whose ends cross keeps its $ where it was", async () => {
    const got = rules(
      await after("insert", 7, rule("A5:A9", 1, "SUM($A$7:A7)")),
    );
    expect(got).toEqual(["A5:A6 1 SUM($A$8:A8)", "A7:A10 2 SUM($A$8:A9)"]);
  });
});

/** What every formula cell and ruled cell of a book reads, by the cells' rows before the change. */
function judge(k: number, op: Op, s: Sample): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const gone = (r: number): boolean => op === "delete" && r === k;
  const left = (r: number): number | null => (gone(r) ? null : r);
  const put = (name: string, f: string, down = 0): void => {
    out.set(name, reads(f, down, left));
  };
  for (let r = 1; r <= ROWS; r++) {
    const b = s.data.get(`B${r}`);
    if (b !== undefined && !gone(r)) put(`data B${r}`, b);
    const a = s.side.get(`A${r}`);
    if (a !== undefined) put(`side A${r}`, a);
    const sh = s.shared;
    if (sh && r >= sh.top && r <= sh.bottom && !gone(r))
      put(`data C${r}`, sh.f, r - sh.top);
  }
  s.blocks.forEach((b) => {
    const first = Math.min(...b.areas.map((a) => a.col));
    const top = Math.min(...b.areas.map((a) => a.top));
    for (const a of b.areas)
      for (let r = a.top; r <= a.bottom; r++)
        if (!gone(r))
          for (const rule of b.rules)
            out.set(
              `rule ${rule.id} ${COLS[a.col]}${r}`,
              reads(rule.f, r - top, left, a.col - first),
            );
  });
  return out;
}

/** The same from the written file, its rows named as before. */
function judgeAfter(
  k: number,
  op: Op,
  data: string,
  side: string,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  /** The row before of a row now; null for the inserted one. */
  const was = (r: number): number | null => {
    if (r < k) return r;
    if (op === "delete") return r + 1;
    return r === k ? null : r - 1;
  };
  for (const [tab, xml] of [
    ["data", data],
    ["side", side],
  ] as const)
    for (const [at, f] of Object.entries(formulas(xml))) {
      const row = Number(at.slice(1));
      const before = tab === "data" ? was(row) : row;
      out.set(`${tab} ${at[0]}${before}`, reads(f, 0, was));
    }
  const blocks = data.matchAll(
    /<conditionalFormatting sqref="([^"]+)">(.*?)<\/conditionalFormatting>/g,
  );
  for (const [, sqref = "", inner = ""] of blocks) {
    const areas = sqref.split(" ").map((a) => {
      const [from = "", to = from] = a.split(":");
      return {
        col: COLS.indexOf(from[0] as string),
        top: +from.slice(1),
        bottom: +to.slice(1),
      };
    });
    const top = Math.min(...areas.map((a) => a.top));
    const first = Math.min(...areas.map((a) => a.col));
    // Priorities are renumbered when a rule splits: the mark says which rule it was.
    for (const [, id, f = ""] of inner.matchAll(
      /data-rule="(\d+)"><formula>([^<]*)/g,
    ))
      for (const a of areas)
        for (let r = a.top; r <= a.bottom; r++) {
          const before = was(r);
          if (before === null) continue;
          const name = `rule ${id} ${COLS[a.col]}${before}`;
          expect(out.has(name), `${name} twice`).toBe(false);
          out.set(name, reads(f, r - top, was, a.col - first));
        }
  }
  return out;
}

describe("200 random books read the same cells after the change", () => {
  it.each<Op>(["delete", "insert"])("%s", { timeout: 30_000 }, async (op) => {
    let checked = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const s = sample(seed);
      const k = 1 + dice(seed + 1000)(ROWS);
      const get = await changed(op, k, {
        data: { rows: dataRows(s), after: rulesXml(s) },
        side: { rows: sideRows(s) },
      });
      const expected = judge(k, op, s);
      const got = judgeAfter(k, op, get(DATA), get(SIDE));
      expect({ seed, k, got: sorted(got) }).toEqual({
        seed,
        k,
        got: sorted(expected),
      });
      checked += expected.size;
    }
    expect(checked).toBeGreaterThan(1500);
  });
});

const sorted = (m: Map<string, string[]>): [string, string[]][] =>
  [...m].sort(([a], [b]) => a.localeCompare(b));
