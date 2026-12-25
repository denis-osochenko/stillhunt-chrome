import { describe, expect, it } from "vitest";
import { TrackerError } from "@/errors";
import { categoriesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { rowKey } from "@/tracker/keys";
import { SEED_LABELS } from "@/tracker/labels";
import type { Cell, TrackerTables } from "@/tracker/parse";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import {
  backendFor,
  readTables,
  ruleXml,
  trackerBytes,
  type TrackerSpec,
} from "@@/test/helpers/excel-tracker";
import { Workbook } from "../xlsx/workbook";
import { newTracker } from "./create";

const TODAY = "2025-12-25";
const HEADER = [
  "Company",
  "Title",
  "Status",
  "Added on",
  "Updated on",
  "Notes",
];
const JOBS: Cell[][] = [
  ["Acme", "Engineer", "Applied", 45990, 45990, "n1"],
  ["Globex", "Designer", "Saved", 45991, 45992, ""],
  ["Initech", "Analyst", "Rejected", 45993, 45994, ""],
];
const tables = (over: Partial<TrackerTables> = {}): TrackerTables => ({
  main: [HEADER, ...JOBS],
  statuses: statusesTable(SEED_LABELS),
  categories: categoriesTable(SEED_CATEGORIES),
  settings: settingsTable({ statusMode: "single" }),
  ...over,
});
const open = (spec: Partial<TrackerSpec> = {}) =>
  backendFor(trackerBytes({ tables: tables(), ...spec }), {
    today: () => TODAY,
  });
const ref = (company: string, title: string) => ({
  key: rowKey(company, title),
  rowNumber: 0,
});
const companies = (t: TrackerTables) => t.main.slice(1).map((r) => r[0] ?? "");
const xmlOf = async (bytes: Uint8Array, part = "/xl/worksheets/sheet1.xml") =>
  (await Workbook.open(bytes)).pkg.text(part) ?? "";
const failure = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e as TrackerError,
  );

describe("backend load", () => {
  it("tidies the file with one save, then has nothing to write", async () => {
    const { backend, handle } = open({
      tables: tables({
        statuses: undefined,
        categories: undefined,
        settings: undefined,
      }),
    });
    const first = await backend.load();
    expect(handle.writes).toBe(1);
    expect(first.rows.map((r) => r.company)).toEqual([
      "Globex",
      "Acme",
      "Initech",
    ]);
    expect(first.schema.categories.map((c) => c.color)).toEqual(
      SEED_CATEGORIES.map((c) => c.color),
    );
    const stored = await readTables(handle.bytes);
    expect(companies(stored)).toEqual(["Globex", "Acme", "Initech"]);
    expect(stored.statuses).toHaveLength(SEED_LABELS.length + 1);
    expect(stored.settings?.at(-1)?.[0]).toBe("Formatting version");

    const second = await backend.load();
    expect(handle.writes).toBe(1);
    expect(second).toEqual({ ...first, fileStamp: second.fileStamp });
    const fresh = backendFor(handle.bytes);
    await fresh.backend.load();
    expect(fresh.handle.writes).toBe(0);
  });

  it("follows a changed category colour", async () => {
    const { backend, handle } = open();
    await backend.load();
    expect(await xmlOf(handle.bytes, "/xl/styles.xml")).toContain("FFFFF2CC");
    const next = SEED_CATEGORIES.map((c) =>
      c.name === "Saved" ? { ...c, color: "#CFE2F3" } : c,
    );
    handle.changeOutside(
      trackerBytes({ tables: tables({ categories: categoriesTable(next) }) }),
    );
    await backend.load();
    const xml = await xmlOf(handle.bytes);
    const styles = await xmlOf(handle.bytes, "/xl/styles.xml");
    const [, dxf] =
      /dxfId="(\d+)" priority="2"><formula>[^<]*",saved,"/.exec(xml) ?? [];
    expect(styles.split("<dxf>")[Number(dxf) + 1]).toContain("FFCFE2F3");
  });

  it("keeps the user's own rules, extra tabs and columns", async () => {
    const main = [
      [...HEADER, "Referral"],
      ...JOBS.map((r, i) => [...r, `ref ${i}`]),
    ];
    const { backend, handle } = open({
      tables: tables({ main }),
      main: { after: ruleXml(['$A2="Acme"']) },
      more: [{ name: "Private", rows: [["mine", "=1+1"]] }],
    });
    const { rows } = await backend.load();
    expect(rows.map((r) => r.extra.Referral)).toEqual([
      "ref 1",
      "ref 0",
      "ref 2",
    ]);
    expect(await xmlOf(handle.bytes)).toContain('$A2="Acme"');
    expect(await xmlOf(handle.bytes, "/xl/worksheets/sheet5.xml")).toContain(
      "<f>1+1</f>",
    );
  });

  it("shows formulas and typed cells as the file does, and counts from 1904", async () => {
    const date = 45990 - 1462;
    const { backend } = open({
      workbook: '<workbookPr date1904="1"/>',
      tables: tables({
        main: [
          [...HEADER, "Next step", "Score", "Remote"],
          ["Acme", "Engineer", "Saved", date, date, "", date, 5, true],
        ],
      }),
      formulas: ["1:7"],
      main: {},
    });
    const [row] = (await backend.load()).rows;
    expect(row).toMatchObject({
      addedOn: "2025-11-29",
      formulas: ["Score"],
      typed: ["Next step", "Score", "Remote"],
      extra: { Score: "5", Remote: "TRUE" },
    });
  });

  it("reports the stamp the pages compare with", async () => {
    const { backend, handle } = open();
    const { fileStamp } = await backend.load();
    const file = await handle.getFile();
    expect(fileStamp).toBe(`${file.lastModified}-${file.size}`);
  });

  it("writes nothing for a file without Company and Title", async () => {
    const { backend, handle } = open({ tables: { main: [["Name"], ["x"]] } });
    expect((await failure(backend.load()))?.code).toBe("SchemaInvalid");
    expect(handle.writes).toBe(0);
  });
});

describe("backend jobs", () => {
  it("adds a job into the blank row below, dressed like its neighbours", async () => {
    const { backend, handle } = open();
    await backend.load();
    const added = await backend.insertRow({
      company: "Umbrella",
      title: "QA",
      status: "Applied",
      notes: "=1+1",
    });
    expect(added.rowNumber).toBe(3);
    const t = await readTables(handle.bytes);
    expect(t.main[2]).toEqual([
      "Umbrella",
      "QA",
      "Applied",
      46016,
      46016,
      "=1+1",
    ]);
    const book = await Workbook.open(handle.bytes);
    const [tab] = book.tabs();
    if (!tab) throw new Error("no tab");
    expect(book.styles.isDate(book.sheet(tab).style(3, 4))).toBe(true);
    expect(book.sheet(tab).hasFormula(3, 6)).toBe(false);
  });

  it("keeps a total under the jobs and its range over all of them", async () => {
    const main = [
      HEADER,
      ...JOBS,
      ["Total", { v: 3, f: "COUNTA(A2:A4)" }] as unknown as Cell[],
    ];
    const { backend, handle } = open({ tables: tables({ main }) });
    expect((await backend.load()).rows).toHaveLength(3);
    await backend.insertRow({ company: "New", title: "x", status: "Saved" });
    expect((await backend.load()).rows).toHaveLength(4);
    const t = await readTables(handle.bytes);
    expect(companies(t).at(-1)).toBe("Total");
    expect(await xmlOf(handle.bytes)).toContain("<f>COUNTA(A2:A5)</f>");
  });

  it("does not take a blank row that a formula counts with those below", async () => {
    const main = [HEADER, ...JOBS];
    const { backend, handle } = open({
      tables: tables({ main }),
      more: [{ name: "Stats", rows: [["=COUNTA(Tracker!A5:A9)"]] }],
    });
    await backend.insertRow({ company: "New", title: "x", status: "Saved" });
    expect(await xmlOf(handle.bytes, "/xl/worksheets/sheet5.xml")).toContain(
      "Tracker!A6:A10",
    );
    expect((await backend.load()).rows).toHaveLength(4);
  });

  it.each([
    [
      "a note",
      {
        main: { rels: [["comments", "/xl/comments1.xml"] as [string, string]] },
        parts: {
          "xl/comments1.xml": [
            '<comments><commentList><comment ref="A5"/></commentList></comments>',
            "application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml",
          ] as [string, string],
        },
      },
      "/xl/comments1.xml",
      'ref="A6"',
    ],
    [
      "a formula",
      { more: [{ name: "Stats", rows: [["=Tracker!A5"]] }] },
      "/xl/worksheets/sheet5.xml",
      "Tracker!A6",
    ],
    [
      "a link",
      {
        main: {
          after: '<hyperlinks><hyperlink ref="A5" location="A1"/></hyperlinks>',
        },
      },
      "/xl/worksheets/sheet1.xml",
      '<hyperlink ref="A6"',
    ],
  ])(
    "does not take a blank row that %s belongs to",
    async (_, spec, part, want) => {
      const { backend, handle } = open(spec);
      await backend.insertRow({ company: "New", title: "x", status: "Saved" });
      expect(await xmlOf(handle.bytes, part)).toContain(want);
      expect((await backend.load()).rows).toHaveLength(4);
    },
  );

  it("adds the first job to a tracker that has none", async () => {
    const { backend, handle } = backendFor(await newTracker("history"), {
      today: () => TODAY,
    });
    await backend.insertRow({ company: "Acme", title: "Dev", status: "Saved" });
    const { rows } = await backend.load();
    expect(rows).toEqual([
      expect.objectContaining({ company: "Acme", addedOn: TODAY }),
    ]);
    expect(await xmlOf(handle.bytes)).toContain('<autoFilter ref="A1:H2"/>');
  });

  it.each([
    ["no note", undefined],
    ["a note left on row 2", '<comment ref="A2"/>'],
  ])(
    "keeps what refers to the jobs on them from the first one on (%s)",
    async (_, comment) => {
      const { backend, handle } = open({
        tables: tables({ main: [HEADER] }),
        main: {
          after:
            '<dataValidations count="1"><dataValidation type="list" sqref="C2:C1048576"><formula1>"a,b"</formula1></dataValidation></dataValidations>',
          ...(comment
            ? {
                rels: [["comments", "/xl/comments1.xml"] as [string, string]],
              }
            : {}),
        },
        names:
          '<definedName name="all">OFFSET(Tracker!$C$2,0,0,COUNTA(Tracker!$C:$C)-1,1)</definedName>',
        more: [
          {
            name: "Stats",
            rows: [
              [
                "=COUNTA(Tracker!$A$2:$A$500)",
                "=ROW(Tracker!$A$2)",
                "=Tracker!$A$2:$A$2",
              ],
            ],
          },
        ],
        ...(comment
          ? {
              parts: {
                "xl/comments1.xml": [
                  `<comments><commentList>${comment}</commentList></comments>`,
                  "application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml",
                ] as [string, string],
              },
            }
          : {}),
      });
      await backend.insertRow({ company: "One", title: "x", status: "Saved" });
      await backend.insertRow({ company: "Two", title: "x", status: "Saved" });
      expect(companies(await readTables(handle.bytes))).toEqual(
        expect.arrayContaining(["One", "Two"]),
      );
      const stats = await xmlOf(handle.bytes, "/xl/worksheets/sheet5.xml");
      // A row put in moves the far end down, as in Excel; the start stays.
      expect(stats).toMatch(/COUNTA\(Tracker!\$A\$2:\$A\$50[02]\)/);
      expect(stats).toContain("ROW(Tracker!$A$2)");
      expect(stats).toContain("Tracker!$A$2:$A$3");
      expect(await xmlOf(handle.bytes)).toMatch(/sqref="C2:C1048576"/);
      expect(await xmlOf(handle.bytes, "/xl/workbook.xml")).toContain(
        "OFFSET(Tracker!$C$2,",
      );
      if (comment)
        expect(await xmlOf(handle.bytes, "/xl/comments1.xml")).toContain(
          'ref="A4"',
        );
    },
  );

  it("moves what stands beside the empty job rows as it is, with its merge, array and list", async () => {
    const { backend, handle } = open({
      tables: tables({
        main: [
          HEADER,
          [...HEADER.map(() => null), null, "How to", null, "Low"],
          [...HEADER.map(() => null), null, null, null, "High"],
        ],
      }),
      main: {
        after: '<mergeCells count="1"><mergeCell ref="H2:I3"/></mergeCells>',
      },
      names:
        '<definedName name="options">Tracker!$J$2:$J$3</definedName><definedName name="jobs">Tracker!$A$2:$J$90</definedName>',
    });
    await backend.insertRow({ company: "One", title: "x", status: "Saved" });
    await backend.insertRow({ company: "Two", title: "x", status: "Saved" });
    expect((await backend.load()).rows).toHaveLength(2);
    expect(await xmlOf(handle.bytes)).toContain('<mergeCell ref="H4:I5"/>');
    const names = await xmlOf(handle.bytes, "/xl/workbook.xml");
    expect(names).toContain("Tracker!$J$4:$J$5<");
    expect(names).toContain("Tracker!$A$2:$J$92<");
  });

  it.each([
    // Row 2 before the first job, and what the formulas read after three.
    [
      "a total in row 2",
      [[null, "Total", "=COUNTA(A2:A500)"]],
      ["<f>COUNTA(A2:A503)</f>"],
    ],
    [
      "formulas prepared for the jobs",
      [2, 3, 4, 5].map((r) => [null, `=IF(A${r}="","",D${r})`]),
      ['<f>IF(A5="","",D5)</f>', '<f>IF(A8="","",D8)</f>'],
    ],
    [
      "a running count",
      [[null, "=COUNTA($A$2:A2)"]],
      ["<f>COUNTA($A$2:A5)</f>"],
    ],
  ])(
    "keeps ranges over the jobs on them with %s",
    async (_, beside, formulas) => {
      const { backend, handle } = open({
        tables: tables({
          main: [
            HEADER,
            ...beside.map((cells) => [...HEADER.map(() => null), ...cells]),
          ],
        }),
        main: {
          after:
            '<dataValidations count="1"><dataValidation type="custom" sqref="A2:H5"><formula1>TRUE</formula1></dataValidation></dataValidations>',
        },
        names: '<definedName name="jobs">Tracker!$A$2:$H$5</definedName>',
      });
      for (const company of ["One", "Two", "Three"]) {
        await backend.insertRow({ company, title: "x", status: "Saved" });
        await backend.load(); // throws when a save locked the file
      }
      expect((await backend.load()).rows).toHaveLength(3);
      const xml = await xmlOf(handle.bytes);
      for (const f of formulas) expect(xml).toContain(f);
      expect(xml).toContain('sqref="A2:H8"');
      expect(await xmlOf(handle.bytes, "/xl/workbook.xml")).toContain(
        "Tracker!$A$2:$H$8<",
      );
    },
  );

  it.each(
    [0, 1, 4].flatMap((jobs) =>
      [false, true].map((total) => [jobs, total] as const),
    ),
  )(
    "keeps every reference right through a sort and three adds (%i jobs, total: %s)",
    async (jobs, total) => {
      const names = Array.from({ length: jobs }, (_, i) => `Job ${i + 1}`);
      const last = Math.max(jobs + 1, 2);
      const { backend, handle } = open({
        tables: tables({
          main: [
            HEADER,
            ...names.map((n) => [n, "x", "Saved", 45990, 45990, ""]),
            ...(jobs === 0 ? [[]] : []), // the row for the first job
            ...(total ? [["Total", `=COUNTA(B2:B${last})`]] : []),
          ],
        }),
        names: `<definedName name="jobs">Tracker!$A$2:$F$${last}</definedName>`,
        more: [
          {
            name: "Stats",
            rows: [["=COUNTA(Tracker!$A$2:$A$500)", "=Tracker!A2"]],
          },
        ],
      });
      if (jobs > 0)
        await backend.setStatus(ref(`Job ${jobs}`, "x"), "Applied", ["Saved"]);
      for (const company of ["One", "Two", "Three"]) {
        await backend.insertRow({ company, title: "x", status: "Saved" });
        await backend.load(); // throws when a save locked the file
      }
      const end = jobs + 4;
      expect((await backend.load()).rows).toHaveLength(jobs + 3);
      const book = await xmlOf(handle.bytes, "/xl/workbook.xml");
      const stats = await xmlOf(handle.bytes, "/xl/worksheets/sheet5.xml");
      if (total)
        expect(await xmlOf(handle.bytes)).toContain(
          `<f>COUNTA(B2:B${end})</f>`,
        );
      expect(book).toContain(`Tracker!$A$2:$F$${end}<`);
      expect(stats).toContain("COUNTA(Tracker!$A$2:$A$50");
      // A cell of a job follows that job.
      const at = Number(/<f>Tracker!A(\d+)</.exec(stats)?.[1]);
      const { main } = await readTables(handle.bytes);
      if (jobs > 0) expect(main[at - 1]?.[0]).toBe("Job 1");
    },
  );

  it("moves a job and leaves a date that is a formula alone", async () => {
    const { backend, handle } = open({ formulas: ["1:4"] });
    await backend.load();
    const { ref: at } = await backend.setStatus(
      ref("Acme", "Engineer"),
      "Offer",
      ["Applied"],
    );
    expect(at.rowNumber).toBe(2); // offers come first
    const t = await readTables(handle.bytes);
    const acme = t.main.find((r) => r[0] === "Acme");
    expect(acme?.slice(2, 5)).toEqual(["Offer", 45990, 45990]);
    expect(await xmlOf(handle.bytes)).toContain("<f>A1&amp;B1</f>");
    expect(companies(await tablesAfterLoad(backend, handle))).toEqual([
      "Acme",
      "Globex",
      "Initech",
    ]);
  });

  it("refuses to replace a status that is a formula", async () => {
    const { backend, handle } = open({ formulas: ["1:2"] });
    await backend.load();
    const writes = handle.writes;
    const e = await failure(
      backend.setStatus(ref("Acme", "Engineer"), "Offer", ["Applied"]),
    );
    expect(e?.code).toBe("FormulaCell");
    expect(handle.writes).toBe(writes);
  });

  it("refuses a text Excel cannot hold", async () => {
    const { backend, handle } = open();
    const e = await failure(
      backend.updateCells(
        ref("Acme", "Engineer"),
        { Notes: "x".repeat(32768) },
        {},
      ),
    );
    expect(e?.code).toBe("SchemaInvalid");
    expect(handle.writes).toBe(0);
    await backend.updateCells(ref("Acme", "Engineer"), { Notes: "ok" }, {});
    expect((await readTables(handle.bytes)).main[1]?.[5]).toBe("ok");
  });
});

const tablesAfterLoad = async (
  backend: { load(): Promise<unknown> },
  handle: { bytes: Uint8Array },
) => {
  await backend.load();
  return readTables(handle.bytes);
};

describe("backend saving", () => {
  it("puts a change on top of what another program saved meanwhile", async () => {
    const { backend, handle } = open();
    await backend.load();
    const other = tables();
    other.main = [
      HEADER,
      JOBS[1] as Cell[],
      ["Acme", "Engineer", "Applied", 45990, 45990, "typed in Excel"],
      ["Hooli", "PM", "Applied", 45900, 45900, ""],
    ];
    handle.duringSave = () =>
      handle.changeOutside(trackerBytes({ tables: other }));
    await backend.setStatus(ref("Acme", "Engineer"), "Offer", ["Applied"]);
    expect(handle.aborted).toBe(1);
    const t = await readTables(handle.bytes);
    expect(t.main.find((r) => r[0] === "Acme")).toEqual([
      "Acme",
      "Engineer",
      "Offer",
      45990,
      46016,
      "typed in Excel",
    ]);
    expect(companies(t)).toContain("Hooli");
  });

  it("reports a conflict with what another program saved, and writes nothing", async () => {
    const { backend, handle } = open();
    await backend.load();
    const theirs = tables();
    theirs.main = [HEADER, ["Acme", "Engineer", "Rejected", 45990, 45990, ""]];
    const bytes = trackerBytes({ tables: theirs });
    handle.duringSave = () => handle.changeOutside(bytes);
    const e = await failure(
      backend.setStatus(ref("Acme", "Engineer"), "Offer", ["Applied"]),
    );
    expect(e).toMatchObject({
      code: "Conflict",
      current: { Status: "Rejected" },
    });
    expect(handle.bytes).toEqual(bytes);
  });

  it("gives up when the file keeps changing", async () => {
    const { backend, handle } = open();
    const bytes = handle.bytes;
    const again = () => {
      handle.changeOutside(bytes);
      handle.duringSave = again;
    };
    handle.duringSave = again;
    const e = await failure(
      backend.setStatus(ref("Acme", "Engineer"), "Offer", ["Applied"]),
    );
    expect(e?.message).toBe(
      "Can't use “Jobs.xlsx”: another program is using it.",
    );
    expect(handle.writes).toBe(0);
    expect(handle.aborted).toBe(3);
  });

  it.each([
    [
      "createWritable",
      "NoModificationAllowedError",
      "another program is using it",
    ],
    ["write", "QuotaExceededError", "it can't be changed"],
    ["close", "AbortError", "it can't be changed"],
    ["getFile", "NotFoundError", "it was moved, renamed or deleted"],
    ["getFile", "NotReadableError", "another program is using it"],
  ] as const)(
    "a failed %s (%s) changes nothing and the next try works",
    async (step, name, reason) => {
      const { backend, handle } = open();
      await backend.load();
      const before = handle.bytes;
      handle.fail(step, name);
      const change = () =>
        backend.setStatus(ref("Acme", "Engineer"), "Offer", ["Applied"]);
      expect(await failure(change())).toMatchObject({
        code: "FileProblem",
        message: `Can't use “Jobs.xlsx”: ${reason}.`,
      });
      expect(handle.bytes).toBe(before);
      handle.fail(step, null);
      expect((await backend.load()).rows.map((r) => r.status)).toEqual([
        ["Saved"],
        ["Applied"],
        ["Rejected"],
      ]);
      expect((await change()).transition.changed).toBe(true);
    },
  );

  it("saves many quick changes in order", async () => {
    const { backend, handle } = open();
    for (let i = 0; i < 15; i++)
      await backend.insertRow({
        company: `C${i}`,
        title: "T",
        status: "Saved",
      });
    const t = await readTables(handle.bytes);
    expect(new Set(companies(t)).size).toBe(18);
    expect(handle.writes).toBe(15);
  });

  it("counts a save as done when the file cannot be looked at afterwards", async () => {
    const { backend, handle } = open();
    await backend.load();
    const { writes } = handle;
    handle.afterClose = () => handle.fail("getFile", "NotFoundError");
    const { transition } = await backend.setStatus(
      ref("Acme", "Engineer"),
      "Offer",
      ["Applied"],
    );
    expect(transition.changed).toBe(true);
    expect(handle.writes).toBe(writes + 1);
    expect(await failure(backend.load())).toMatchObject({
      code: "FileProblem",
    });
  });

  it("keeps the link behind a title that changes", async () => {
    const { backend, handle } = open({
      main: {
        after: '<hyperlinks><hyperlink ref="B2" r:id="rId1"/></hyperlinks>',
        rels: [["hyperlink", "/posting"]],
      },
    });
    await backend.updateCells(
      ref("Acme", "Engineer"),
      { Title: "Senior Engineer" },
      { Title: "Engineer" },
    );
    expect(await xmlOf(handle.bytes)).toMatch(
      /<hyperlink ref="B\d" r:id="rId1"\/>/,
    );
  });

  it("leaves a changed Link pointing at its new address", async () => {
    const main = [
      ["Company", "Title", "Link"],
      ["Acme", "Dev", "https://example.com/old"],
    ];
    const { backend, handle } = open({
      tables: tables({ main }),
      main: {
        after: '<hyperlinks><hyperlink ref="C2" r:id="rId1"/></hyperlinks>',
        rels: [["hyperlink", "/old"]],
      },
    });
    await backend.updateCells(
      ref("Acme", "Dev"),
      { Link: "https://example.com/new" },
      { Link: "https://example.com/old" },
    );
    const book = await Workbook.open(handle.bytes);
    expect(
      book.pkg.rels("/xl/worksheets/sheet1.xml").map((r) => r.target),
    ).toContain("https://example.com/new");
  });
});

describe("backend access and content", () => {
  it("reports damage in a part that is read late as a file problem", async () => {
    const unreadable = {
      code: "FileProblem",
      message: "Can't use “Jobs.xlsx”: it isn't a readable Excel file.",
    };
    const damaged = open({ main: { after: "<oops>" } });
    expect(await failure(damaged.backend.load())).toMatchObject(unreadable);
    // Notes are only read when rows move.
    const { backend, handle } = open({
      main: { rels: [["comments", "/xl/comments1.xml"]] },
      parts: {
        "xl/comments1.xml": [
          "<comments><comment></comments>",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml",
        ],
      },
    });
    const before = handle.bytes;
    expect(
      await failure(
        backend.insertRow({ company: "New", title: "x", status: "Saved" }),
      ),
    ).toMatchObject(unreadable);
    expect(handle.bytes).toBe(before);
  });

  it("needs Chrome's access, and says when the file is not on this computer", async () => {
    const { backend, handle } = open();
    handle.permission = "prompt";
    expect(await failure(backend.load())).toMatchObject({
      code: "AccessNeeded",
      message:
        "Allow access to “Jobs.xlsx” to see the latest copy and make changes.",
    });
    const { ExcelBackend } = await import("./backend");
    const { TrackerFile } = await import("./file");
    const { memoryHandles } = await import("@@/test/helpers/file-handle");
    const elsewhere = new ExcelBackend(
      new TrackerFile(memoryHandles(), "f9", "Jobs.xlsx"),
    );
    expect(await failure(elsewhere.load())).toMatchObject({
      code: "FileNotHere",
      message:
        "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
    });
  });

  it("refuses a file it could not keep right, until it is", async () => {
    const { backend, handle } = open({
      more: [{ name: "Stats", rows: [["=SUM(Tracker!D2:D3)"]] }],
    });
    const before = handle.bytes;
    expect(await failure(backend.load())).toMatchObject({
      code: "FileProblem",
      message: expect.stringMatching(
        /^Can't use “Jobs.xlsx”: it contains a formula \(Stats, row 1\) that covers only some of the jobs, which \S+ can't keep safely\.$/,
      ) as string,
    });
    expect(handle.bytes).toBe(before);
    handle.changeOutside(trackerBytes({ tables: tables() }));
    expect((await backend.load()).rows).toHaveLength(3);
  });

  it("refuses bytes that are no workbook", async () => {
    const { backend, handle } = open();
    handle.changeOutside(new Uint8Array([1, 2, 3]));
    expect((await failure(backend.load()))?.message).toBe(
      "Can't use “Jobs.xlsx”: it isn't a readable Excel file.",
    );
    expect(handle.writes).toBe(0);
  });
});

describe("backend statuses and modes", () => {
  it("adds and removes the Status dropdown with the mode, and keeps the list exact", async () => {
    const { backend, handle } = open();
    await backend.load();
    const list = /sqref="C2:C1048576"><formula1>([^<]*)</;
    expect(list.exec(await xmlOf(handle.bytes))?.[1]).toBe(
      `Statuses!$A$2:$A$${SEED_LABELS.length + 1}`,
    );
    const writes = handle.writes;
    await backend.addLabels([{ label: "Ghosted", category: "Closed" }]);
    expect(list.exec(await xmlOf(handle.bytes))?.[1]).toBe(
      `Statuses!$A$2:$A$${SEED_LABELS.length + 2}`,
    );
    await backend.load(); // colours were updated in the same save
    expect(handle.writes).toBe(writes + 1);
    await backend.setStatusMode("history");
    expect(await xmlOf(handle.bytes)).not.toContain("dataValidation");
    await backend.setStatusMode("single");
    expect(await xmlOf(handle.bytes)).toMatch(list);
  });

  it("splits a colour rule that would be too long for Excel", async () => {
    const many = Array.from({ length: 120 }, (_, i) => ({
      label: `Interview round ${i}`,
      category: "In progress",
    }));
    const { backend, handle } = open({
      tables: tables({ statuses: statusesTable([...SEED_LABELS, ...many]) }),
    });
    await backend.load();
    const formulas = [
      ...(await xmlOf(handle.bytes)).matchAll(/<formula>([^<]*)</g),
    ].map((m) => m[1]?.replaceAll("&amp;", "&").replaceAll("&gt;", ">") ?? "");
    expect(Math.max(...formulas.map((f) => f.length))).toBeLessThan(8193);
    for (const { label } of many)
      expect(formulas.join()).toContain(`,${label.toLowerCase()},`);
    const { writes } = handle;
    await backend.load();
    expect(handle.writes).toBe(writes);
  });
});
