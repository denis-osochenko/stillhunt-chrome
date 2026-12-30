/** Hand-made content beside the jobs, through sorts and adds (excel LLD §6). */
import { describe, expect, it } from "vitest";
import { FakeFile } from "@@/test/fakes/excel/fake-file";
import type { BookValue } from "@@/test/fakes/excel/make-book";
import {
  trackerBook,
  type Job,
  type TrackerOptions,
} from "@@/test/fakes/excel/tracker-book";
import { makeBook } from "@@/test/fakes/excel/make-book";
import { trackerSpec } from "@@/test/fakes/excel/tracker-book";
import { checkXlsx } from "@@/test/helpers/check-xlsx";
import { must } from "@@/test/helpers/must";
import { ExcelBackend } from "./backend";
import { Book } from "./book";
import { TrackerFile } from "./tracker-file";

const TODAY = "2026-03-15";
const THREE: Job[] = [
  ["Acme", "a", "Applied", "2026-03-04"],
  ["Globex", "g", "Applied", "2026-03-03"],
  ["Initech", "i", "Applied", "2026-03-02"],
];
const SOME = "a formula that covers only some of the jobs";

function open(bytes: Uint8Array) {
  const file = new FakeFile(bytes);
  const sleep = async () => {};
  const tracker = new TrackerFile(file, sleep);
  const backend = new ExcelBackend(async () => tracker, {
    today: () => TODAY,
    sleep,
  });
  const book = async () => {
    expect(checkXlsx(must(file.bytes))).toEqual([]);
    return Book.open(must(file.bytes));
  };
  return { file, backend, book };
}

async function add(backend: ExcelBackend, ...companies: string[]) {
  for (const company of companies)
    await backend.insertRow({ company, title: "t", status: "Saved" });
}

async function refused(bytes: Uint8Array): Promise<string> {
  const { file, backend } = open(bytes);
  const error = await backend.inspect().then(
    () => "accepted",
    (e: Error) => e.message,
  );
  expect(file.saves).toBe(0);
  return error;
}

const formulas = (book: Book, tab: number): string[] => {
  const sheet = book.wb.sheet(must(book.wb.tabs[tab]).path as string);
  return [...sheet.eachRow()].flatMap((r) =>
    r.cells.flatMap((c) => {
      const f = c.el.child("f");
      return f ? [`${r.number}:${f.text}`] : [];
    }),
  );
};

describe("OFFSET from the first job row", () => {
  const list = "OFFSET(Tracker!$A$2,0,0,COUNTA(Tracker!$A:$A)-1,1)";
  const options: TrackerOptions = {
    jobs: THREE,
    book: { names: `<definedName name="JobList">${list}</definedName>` },
    tabs: [{ name: "Stats", rows: [[{ f: `COUNTA(${list})`, v: 3 }]] }],
  };

  it("keeps its start when the job there moves and when jobs are added", async () => {
    const { backend, book } = open(trackerBook(options));
    const { rows } = await backend.load();
    await backend.setStatus(must(rows[0]).ref, "Rejected", ["Applied"]);
    await add(backend, "Umbrella", "Hooli");
    const after = await book();
    expect(after.wb.pkg.text(after.wb.path)).toContain(`>${list}<`);
    expect(formulas(after, 4)).toEqual([`1:COUNTA(${list})`]);
  });

  it("refuses a start in a later job row", async () => {
    const o = (f: string) =>
      trackerBook({
        jobs: THREE,
        tabs: [{ name: "Stats", rows: [[{ f, v: 1 }]] }],
      });
    expect(await refused(o("SUM(OFFSET(Tracker!$G$3,0,0,2,1))"))).toContain(
      SOME,
    );
  });
});

describe("a range to INDEX from the row below the last job", () => {
  const f = "COUNTA(Tracker!$A$5:INDEX(Tracker!A:A,9))";

  it("is refused at pick: the next job would come into it", async () => {
    const tabs = [{ name: "Stats", rows: [[{ f, v: 0 }]] }];
    expect(await refused(trackerBook({ jobs: THREE, tabs }))).toContain(SOME);
  });

  it("is taken from the header down", async () => {
    const all = f.replace("$5", "$1");
    const tabs = [{ name: "Stats", rows: [[{ f: all, v: 4 }]] }];
    const { backend, book } = open(trackerBook({ jobs: THREE, tabs }));
    await add(backend, "Umbrella");
    expect(formulas(await book(), 4)).toEqual([`1:${all}`]);
  });
});

describe("totals below a blank row", () => {
  const total = (label: number, extra: BookValue[][] = []): Uint8Array => {
    const spec = trackerSpec({ jobs: THREE });
    const rows = must(must(spec.sheets[0]).rows);
    for (const [i, salary] of [100, 200, 300].entries())
      must(rows[i + 1])[6] = salary;
    const line: BookValue[] = [null, null, null, null, null, null];
    line[label] = "Total";
    rows.push([], [...line, { f: "SUM(G2:G4)", v: 600 }], ...extra);
    return makeBook(spec);
  };

  it.each<[string, number, BookValue[][]]>([
    ["beside the sum", 5, []],
    ["under Status", 3, []],
    ["under Added on", 4, []],
    [
      "under Company, with a second line",
      0,
      [["Yearly", null, null, null, null, null, { f: "G6*12", v: 7200 }]],
    ],
  ])("label %s: stays below, the sum grows", async (_, label, extra) => {
    const { backend, book } = open(total(label, extra));
    const names = async () => (await backend.load()).rows.map((r) => r.company);
    expect(await names()).toEqual(["Acme", "Globex", "Initech"]);
    await add(backend, "Umbrella", "Hooli");
    expect(await names()).toEqual([
      "Hooli",
      "Umbrella",
      "Acme",
      "Globex",
      "Initech",
    ]);
    expect(formulas(await book(), 0)).toEqual(
      extra.length ? ["8:SUM(G2:G6)", "9:G8*12"] : ["8:SUM(G2:G6)"],
    );
  });
});

describe("relative references of rules", () => {
  const jobs: Job[] = [...THREE, ["Stark", "s", "Saved", "2026-03-01"]];
  const rules = (cf: string, f: string, dv: string, source: string) =>
    `<conditionalFormatting sqref="${cf}"><cfRule type="expression" priority="1"><formula>${f}</formula></cfRule></conditionalFormatting>` +
    `<dataValidations><dataValidation type="list" sqref="${dv}"><formula1>${source}</formula1></dataValidation></dataValidations>`;
  const texts = (book: Book): string[] => {
    const all = [...book.mainSheet.frame.descendants()];
    return all.flatMap((e) => {
      const at = e.attr("sqref");
      const inner = [...e.descendants()].find(
        (d) => d.name === "formula" || d.name === "formula1",
      );
      return at &&
        inner &&
        !inner.text.includes("stillhunt") &&
        !inner.text.includes("Statuses")
        ? [`${at} ${inner.text}`]
        : [];
    });
  };

  it("leaves cells of other tabs where they are", async () => {
    const spec = trackerSpec({
      jobs,
      main: { after: rules("A5", "$D5=Lists!A3", "I5", "Lists!A1:A3") },
      tabs: [{ name: "Lists", rows: [["High"], ["Medium"], ["Low"]] }],
    });
    const { backend, book } = open(makeBook(spec));
    await backend.load();
    expect(texts(await book())).toEqual(["A2 $D2=Lists!A3", "I2 Lists!A1:A3"]);
    await add(backend, "Umbrella");
    expect(texts(await book())).toEqual(["A3 $D3=Lists!A3", "I3 Lists!A1:A3"]);
  });

  it("a rule and a dropdown over the only job take in the jobs added later", async () => {
    const after = rules("A2:H2", '$D2="Offer"', "I2", '"yes,no"');
    const { backend, book } = open(
      trackerBook({ jobs: [["Acme", "a", "Applied", TODAY]], main: { after } }),
    );
    await add(backend, "Umbrella", "Hooli");
    expect(texts(await book())).toEqual([
      'A2:H4 $D2="Offer"',
      'I2:I4 "yes,no"',
    ]);
  });

  it("follows the job a one-row rule looks at, above or below it", async () => {
    // Stark (row 5) goes to row 2; the job of row 3 goes to row 4.
    const { backend, book } = open(
      trackerBook({
        jobs,
        main: { after: rules("A5", "$D5=$D3", "G3", "G3&lt;&gt;G5") },
      }),
    );
    await backend.load();
    expect(texts(await book())).toEqual(["A2 $D2=$D4", "G4 G4<>G2"]);
    await add(backend, "Umbrella");
    expect(texts(await book())).toEqual(["A3 $D3=$D5", "G5 G5<>G3"]);
  });

  it("refuses a rule over several jobs that looks at another row", async () => {
    const o = (cf: string, f: string) =>
      trackerBook({ jobs, main: { after: rules(cf, f, "I2", `"a,b"`) } });
    expect(await refused(o("A4:H5", "$A4=$A2"))).toContain(SOME);
    expect(await refused(o("A4:H5", "$A4=Lists!A1"))).toContain(SOME);
    expect(await refused(o("A4:H5", "$A4=$B4"))).toBe("accepted");
    expect(await refused(o("A2:H5", "$A2=$A1"))).toBe("accepted");
  });
});

describe("a running range in a rule over all jobs", () => {
  /** Marks a company already seen between job row `from` and the row of the cell. */
  const running = (from: number): Uint8Array =>
    trackerBook({
      jobs: THREE,
      main: {
        after: `<conditionalFormatting sqref="A2:A4"><cfRule type="expression" priority="1"><formula>COUNTIF($A$${from}:$A2,$A2)&gt;1</formula></cfRule></conditionalFormatting>`,
      },
    });

  it("is taken when it starts at the first job", async () => {
    expect(await refused(running(2))).toBe("accepted");
  });

  it("is refused at pick when it starts at a later job, which may move", async () => {
    expect(await refused(running(3))).toContain(SOME);
  });
});

describe("content in rows the jobs grow into", () => {
  const one: Job[] = [["Acme", "a", "Applied", "2026-03-04"]];

  it.each<[string, TrackerOptions]>([
    [
      SOME,
      {
        tabs: [{ name: "Stats", rows: [[{ f: "SUM(Tracker!G3:G20)", v: 0 }]] }],
      },
    ],
    [
      "cells merged across several jobs",
      { main: { after: `<mergeCells><mergeCell ref="H4:H5"/></mergeCells>` } },
    ],
    [
      "a table that covers only some of the jobs",
      { main: { after: `<autoFilter ref="J4:K9"/>` } },
    ],
    [
      "a scenario or form control tied to a job",
      {
        main: {
          after: `<scenarios><scenario name="s"><inputCells r="G9" val="1"/></scenario></scenarios>`,
        },
      },
    ],
  ])("refuses at pick: %s", async (what, o) => {
    expect(await refused(trackerBook({ jobs: one, ...o }))).toContain(what);
  });

  it("refuses a merge the first jobs would fill", async () => {
    const o = {
      main: { after: `<mergeCells><mergeCell ref="H2:H3"/></mergeCells>` },
    };
    expect(await refused(trackerBook({ jobs: [], ...o }))).toContain(
      "cells merged across several jobs",
    );
  });

  it("takes any number of adds beside what it accepts there", async () => {
    const { backend, book } = open(
      trackerBook({
        jobs: one,
        main: { after: `<mergeCells><mergeCell ref="H7:I7"/></mergeCells>` },
        tabs: [{ name: "Stats", rows: [[{ f: "SUM(Tracker!G2:G20)", v: 0 }]] }],
      }),
    );
    await add(backend, "B", "C", "D", "E", "F", "G", "H");
    expect((await backend.load()).rows).toHaveLength(8);
    expect(formulas(await book(), 4)).toEqual(["1:SUM(Tracker!G2:G20)"]);
  });
});
