import { describe, expect, it, vi } from "vitest";
import { createFakeFile } from "@@/test/fakes/fake-file";
import { partText, row, s, xlsx } from "@@/test/helpers/xlsx-parts";
import { ExcelBackend } from "./backend";

const TODAY = "2026-12-23";
const HEADER = row(
  1,
  s("A1", "Company"),
  s("B1", "Title"),
  s("C1", "Status"),
  s("D1", "Added on"),
  s("E1", "Budget"),
);

async function backendFor(bytes: Uint8Array) {
  const file = createFakeFile(bytes);
  const backend = new ExcelBackend(async () => file, file.name, {
    today: () => TODAY,
  });
  return { file, backend };
}

/** A file as Excel writes one: shared strings, styles, extra content of the user's. */
const excelAuthored = (workbookPr?: string) =>
  xlsx({
    ...(workbookPr ? { workbookPr } : {}),
    sharedStrings: ["Company", "Title", "Status", "Acme", "Engineer", "Saved"],
    styles:
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellXfs count="3"><xf/><xf numFmtId="14"/><xf numFmtId="3"/></cellXfs></styleSheet>',
    sheets: [
      {
        name: "Tracker",
        body: `<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c>${s("D1", "Added on")}${s("E1", "Budget")}</row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2" t="s"><v>5</v></c><c r="D2" s="1"><v>46000</v></c><c r="E2" s="2"><v>120000</v></c></row></sheetData>`,
      },
      {
        name: "My notes",
        body: `<sheetData>${row(1, s("A1", "keep me"))}</sheetData>`,
      },
    ],
  });

describe("ExcelBackend with a file Excel wrote", () => {
  it("reads shared strings, dates and formatted numbers", async () => {
    const { backend } = await backendFor(await excelAuthored());
    const { rows } = await backend.load();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      company: "Acme",
      title: "Engineer",
      status: ["Saved"],
      addedOn: "2025-12-09",
      typed: ["Budget"],
    });
  });

  it("keeps the user's own tabs through a save", async () => {
    const { file, backend } = await backendFor(await excelAuthored());
    await backend.insertRow({
      company: "Globex",
      title: "Designer",
      status: "Saved",
      updatedOn: TODAY,
    });
    expect(await partText(file.bytes(), "xl/worksheets/sheet2.xml")).toContain(
      "keep me",
    );
    const sheet = await partText(file.bytes(), "xl/worksheets/sheet1.xml");
    // The job it pushed down keeps its date and number cells as they were.
    expect(sheet).toContain('<c r="D3" s="1"><v>46000</v></c>');
    expect(sheet).toContain('<c r="E3" s="2"><v>120000</v></c>');
    expect((await backend.load()).rows.map((r) => r.company)).toEqual([
      "Globex",
      "Acme",
    ]);
  });

  it("asks Excel to recalculate when it next opens the file", async () => {
    const { file, backend } = await backendFor(await excelAuthored());
    await backend.load();
    expect(await partText(file.bytes(), "xl/workbook.xml")).toContain(
      'fullCalcOnLoad="1"',
    );
  });

  it("reads and writes dates of a 1904 workbook", async () => {
    const { file, backend } = await backendFor(
      await excelAuthored('<workbookPr date1904="1"/>'),
    );
    expect((await backend.load()).rows[0]?.addedOn).toBe("2029-12-10");
    await backend.insertRow({
      company: "Globex",
      title: "Designer",
      status: "Saved",
      updatedOn: TODAY,
    });
    // 2026-12-23 counted from 1904.
    expect(await partText(file.bytes(), "xl/worksheets/sheet1.xml")).toContain(
      "<v>44917</v>",
    );
    const added = (await backend.load()).rows.find(
      (r) => r.company === "Globex",
    );
    expect(added?.addedOn).toBe(TODAY);
  });

  it("writes text that starts like a formula as text", async () => {
    const { file, backend } = await backendFor(await excelAuthored());
    await backend.insertRow({
      company: '=HYPERLINK("x")',
      title: "A_x000D_ & <B>",
      status: "Saved",
      updatedOn: TODAY,
    });
    const sheet = await partText(file.bytes(), "xl/worksheets/sheet1.xml");
    expect(sheet).not.toContain("<f>");
    const companies = (await backend.load()).rows.map((r) => [
      r.company,
      r.title,
    ]);
    expect(companies).toContainEqual(['=HYPERLINK("x")', "A_x000D_ & <B>"]);
  });
});

describe("ExcelBackend and the file", () => {
  const simple = () =>
    xlsx({
      sheets: [
        {
          name: "Tracker",
          body: `<sheetData>${HEADER}${row(2, s("A2", "Acme"), s("B2", "Engineer"), s("C2", "Saved"))}</sheetData>`,
        },
      ],
    });

  it("writes nothing when the file is already tidy", async () => {
    const { file, backend } = await backendFor(await simple());
    await backend.load();
    const writes = file.writes;
    await backend.load();
    expect(file.writes).toBe(writes);
  });

  it("sees a change another program saved", async () => {
    const { file, backend } = await backendFor(await simple());
    await backend.load();
    expect(await backend.changed()).toBe(false);
    file.replace(file.bytes());
    expect(await backend.changed()).toBe(true);
    await backend.load();
    expect(await backend.changed()).toBe(false);
  });

  it("applies a change to what another program saved meanwhile", async () => {
    const { file, backend } = await backendFor(await simple());
    await backend.load();
    const theirs = createFakeFile(file.bytes());
    await new ExcelBackend(async () => theirs, "x").insertRow({
      company: "Theirs",
      title: "Job",
      status: "Saved",
      updatedOn: TODAY,
    });
    file.duringWrite = () => file.replace(theirs.bytes());
    await backend.insertRow({
      company: "Ours",
      title: "Job",
      status: "Saved",
      updatedOn: TODAY,
    });
    const companies = (await backend.load()).rows.map((r) => r.company);
    expect(companies.sort()).toEqual(["Acme", "Ours", "Theirs"]);
  });

  it("gives up, changing nothing, on a file that keeps changing", async () => {
    const { file, backend } = await backendFor(await simple());
    await backend.load();
    const theirs = file.bytes();
    const again = () => {
      file.duringWrite = again;
      file.replace(theirs);
    };
    file.duringWrite = again;
    await expect(
      backend.addLabels([{ label: "New", category: "Saved" }]),
    ).rejects.toMatchObject({
      code: "FileProblem",
      message: "Can't use “Jobs.xlsx”: another program is using it.",
    });
    expect(file.bytes()).toEqual(theirs);
  });

  it.each([
    ["NotFoundError", "it was moved, renamed or deleted"],
    ["NoModificationAllowedError", "another program is using it"],
    ["UnknownError", "it can't be changed"],
  ])("names the file when it fails with %s", async (name, reason) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { file, backend } = await backendFor(await simple());
    await backend.load();
    file.failing = { read: name, write: name };
    await expect(backend.load()).rejects.toMatchObject({
      code: "FileProblem",
      message: `Can't use “Jobs.xlsx”: ${reason}.`,
    });
    // The failure is seen: no change until the file answers differently.
    expect(await backend.changed()).toBe(false);
    file.failing = {};
    expect(await backend.changed()).toBe(true);
    vi.restoreAllMocks();
  });

  it("says when the file is damaged, and leaves it alone", async () => {
    const { file, backend } = await backendFor(new Uint8Array([1, 2, 3]));
    await expect(backend.load()).rejects.toMatchObject({
      message: "Can't use “Jobs.xlsx”: it isn't a readable Excel file.",
    });
    expect(file.writes).toBe(0);
  });

  it("does not write a file it cannot keep", async () => {
    const { file, backend } = await backendFor(
      await xlsx({
        sheets: [
          {
            name: "Tracker",
            body: `<sheetData>${HEADER}</sheetData><controls/>`,
          },
        ],
      }),
    );
    await expect(backend.load()).rejects.toMatchObject({
      code: "FileProblem",
    });
    await expect(backend.ensureSchema()).rejects.toMatchObject({
      code: "FileProblem",
    });
    expect(file.writes).toBe(0);
  });

  it("asks for access again, and knows when it has it", async () => {
    const { file, backend } = await backendFor(await simple());
    await backend.load();
    file.permission = "prompt";
    await expect(backend.load()).rejects.toMatchObject({ code: "FileAccess" });
    expect(await backend.changed()).toBe(false);
    file.permission = "granted";
    expect(await backend.changed()).toBe(true);
  });

  it("says which file to open when this computer has none", async () => {
    const backend = new ExcelBackend(async () => null, "Jobs.xlsx");
    await expect(backend.load()).rejects.toMatchObject({
      code: "NoFile",
      message:
        "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
    });
    expect(await backend.changed()).toBe(false);
  });
});

describe("ExcelBackend with a file that counts days from 1904", () => {
  it("shows the user's own date column as the date Excel shows", async () => {
    const { backend } = await backendFor(
      await xlsx({
        workbookPr: '<workbookPr date1904="1"/>',
        styles:
          '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellXfs count="2"><xf/><xf numFmtId="14"/></cellXfs></styleSheet>',
        sheets: [
          {
            name: "Tracker",
            body: `<sheetData>${row(1, s("A1", "Company"), s("B1", "Title"), s("C1", "Status"), s("D1", "Added on"), s("E1", "Interview"))}${row(2, s("A2", "Acme"), s("B2", "Engineer"), s("C2", "Saved"), '<c r="D2" s="1"><v>44538</v></c>', '<c r="E2" s="1"><v>44538</v></c>')}</sheetData>`,
          },
        ],
      }),
    );
    const [first] = (await backend.load()).rows;
    expect(first?.addedOn).toBe("2025-12-09");
    expect(first?.extra["Interview"]).toBe("12/9/2025");
  });
});
