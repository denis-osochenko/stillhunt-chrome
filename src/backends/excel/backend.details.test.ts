/** My details in a file: what the contract cannot see (excel LLD §4, §5). */
import { describe, expect, it } from "vitest";
import { FIRST_OWN_STYLE, type SheetSpec } from "@@/test/fakes/excel/make-book";
import { FakeFile } from "@@/test/fakes/excel/fake-file";
import {
  trackerBook,
  type TrackerOptions,
} from "@@/test/fakes/excel/tracker-book";
import { checkXlsx } from "@@/test/helpers/check-xlsx";
import { must } from "@@/test/helpers/must";
import { removeDetail, undoOf } from "@@/test/helpers/removed-detail";
import {
  REMOVED_DATA_MAX,
  type DetailAttempt,
  type DetailChange,
} from "@/tracker/details";
import { ExcelBackend } from "./backend";
import { Book } from "./book";
import { TrackerFile } from "./tracker-file";
import { PRODUCT_NAME } from "@/config";

function backendOn(file: FakeFile) {
  const sleep = async () => {};
  const tracker = new TrackerFile(file, sleep);
  return new ExcelBackend(async () => tracker, {
    today: () => "2026-03-15",
    sleep,
  });
}

const fileWith = (tab: SheetSpec, o: TrackerOptions = {}) =>
  new FakeFile(trackerBook({ ...o, tabs: [tab] }));

const open = (file: FakeFile) => Book.open(must(file.bytes));

/** The tab as saved: its cells, their formats and the rest of the part. */
async function detailsTab(file: FakeFile) {
  expect(checkXlsx(must(file.bytes))).toEqual([]);
  const book = await open(file);
  const sheet = book.wb.sheet(must(book.details).path);
  return {
    book,
    sheet,
    cell: (row: number, col: number) => sheet.cell(row, col)?.outer,
    formula: (row: number, col: number) =>
      sheet.cell(row, col)?.child("f")?.text,
    style: (row: number, col: number) => sheet.styleAt(row, col),
    format: (row: number, col: number) =>
      book.wb.styles.numberFormat(sheet.styleAt(row, col)),
  };
}

const YELLOW = 2;
/** A tab the user made for something else: a merged title, own columns, a formula as a value. */
const HAND: SheetSpec = {
  name: "My details",
  rows: [
    ["Things I paste", null, null, null],
    ["Email", { v: "a@b.example", s: YELLOW }, "forms", { f: "1+1", v: 2 }],
    ["Site", { f: '"x"&".example"', v: "x.example", s: YELLOW }, "own", "n"],
  ],
  after: `<mergeCells count="1"><mergeCell ref="A1:D1"/></mergeCells>`,
};

const set = (name: string, text: string): DetailChange => ({
  kind: "set",
  name,
  field: "value",
  text,
});

describe("ExcelBackend: My details", () => {
  it("reads a hand-made tab without a write", async () => {
    const file = fileWith(HAND);
    const before = file.bytes;
    const backend = backendOn(file);
    // The first load tidies the tracker; the tab is not what makes a write.
    await backend.load();
    const tidied = file.bytes;
    const saves = file.saves;
    expect((await backend.load()).details).toEqual([
      { name: "Email", value: "a@b.example" },
      { name: "Site", value: "x.example" },
    ]);
    expect([file.saves, file.bytes]).toEqual([saves, tidied]);
    expect((await detailsTab(file)).sheet.text).toBe(
      (await detailsTab(new FakeFile(before))).sheet.text,
    );
  });

  it("writes only the cell that changes, keeping its format", async () => {
    const file = fileWith(HAND);
    const before = await detailsTab(file);
    await backendOn(file).changeDetail(set("Email", "c@d.example"));
    const after = await detailsTab(file);
    expect(after.cell(2, 2)).toBe(
      `<c r="B2" s="${YELLOW}" t="inlineStr"><is><t xml:space="preserve">c@d.example</t></is></c>`,
    );
    for (const [row, col] of [
      [1, 1],
      [2, 1],
      [2, 3],
      [2, 4],
      [3, 2],
      [3, 4],
    ] as const)
      expect(after.cell(row, col)).toBe(before.cell(row, col));
    expect(after.sheet.frame.child("mergeCells")?.outer).toContain("A1:D1");
  });

  it("replaces a formula in the value cell with the text", async () => {
    const file = fileWith(HAND);
    await backendOn(file).changeDetail(set("Site", "=1+1"));
    const tab = await detailsTab(file);
    expect(tab.cell(3, 2)).toBe(
      `<c r="B3" s="${YELLOW}" t="inlineStr"><is><t xml:space="preserve">=1+1</t></is></c>`,
    );
    expect(tab.cell(2, 4)).toContain("<f>1+1</f>");
  });

  it("shows numbers, dates and booleans as the file does", async () => {
    const file = fileWith({
      name: "My details",
      rows: [
        ["Name", "Value"],
        ["Born", { v: 46100, s: 1 }],
        ["Pay", { v: 90000, s: 3 }],
        ["Visa", true],
        ["Car", false],
        [{ v: 7 }, 12.5],
      ],
    });
    expect((await backendOn(file).load()).details).toEqual([
      { name: "Born", value: "3/19/2026" },
      { name: "Pay", value: "90,000.00" },
      { name: "Visa", value: "TRUE" },
      { name: "Car", value: "FALSE" },
      { name: "7", value: "12.5" },
    ]);
  });

  it("uses a tab named in another case", async () => {
    const file = fileWith({ ...HAND, name: "MY DETAILS" });
    await backendOn(file).changeDetail(set("Email", "c@d.example"));
    const { book } = await detailsTab(file);
    expect(book.details?.title).toBe("MY DETAILS");
    expect(book.wb.tabs).toHaveLength(5);
    expect(book.doc.tables.details?.[1]?.[1]).toBe("c@d.example");
  });

  it("makes the tab last, with a header and text columns", async () => {
    const file = new FakeFile(trackerBook());
    await backendOn(file).changeDetail(set("Phone", "007"));
    const tab = await detailsTab(file);
    expect(tab.book.wb.tabs.map((t) => t.title).at(-1)).toBe("My details");
    expect([tab.sheet.columnStyle(1), tab.sheet.columnStyle(2)]).not.toContain(
      0,
    );
    expect(tab.book.wb.styles.fillColor(tab.style(1, 1))).toBe("#F1F3F4");
    expect(tab.sheet.text).toContain(`state="frozen"`);
    // Filled, empty and not there: every value cell takes text.
    for (const row of [2, 4, 7, 20])
      expect([tab.format(row, 1), tab.format(row, 2)]).toEqual(["@", "@"]);
    expect(tab.cell(4, 2)).toContain(`t="inlineStr"`);
    expect(tab.cell(2, 2)).toBeDefined();
  });

  it("seeds a blank tab where it stands, with its own look and text cells", async () => {
    const file = new FakeFile(
      trackerBook({
        without: ["Settings"],
        tabs: [
          { name: "My details", rows: [[null], [null, { s: YELLOW }]] },
          { name: "Later" },
        ],
      }),
    );
    await backendOn(file).changeDetail(set("Full name", "Ann"));
    const tab = await detailsTab(file);
    expect(tab.book.wb.tabs.map((t) => t.title)).toEqual([
      "Tracker",
      "Statuses",
      "Categories",
      "My details",
      "Later",
      "Settings",
    ]);
    expect(tab.book.doc.tables.details?.[1]).toEqual(["Full name", "Ann"]);
    expect([tab.format(2, 2), tab.format(3, 2)]).toEqual(["@", "@"]);
    expect(tab.book.wb.styles.fillColor(tab.style(2, 2))).toBe("#FFFF00");
  });

  it("gives an appended row the formats of the row above", async () => {
    const file = fileWith({
      name: "My details",
      rows: [
        ["Name", "Value", "Note"],
        ["A", { v: "1", s: YELLOW }, { v: "n", s: FIRST_OWN_STYLE - 1 }],
      ],
    });
    await backendOn(file).changeDetail({ kind: "add", name: "B", value: "" });
    const tab = await detailsTab(file);
    expect([tab.style(3, 1), tab.style(3, 2), tab.style(3, 3)]).toEqual([
      0,
      YELLOW,
      FIRST_OWN_STYLE - 1,
    ]);
    expect(tab.cell(3, 3)).toBe(`<c r="C3" s="${FIRST_OWN_STYLE - 1}"/>`);
  });

  it("takes no format from the header, and keeps a formula that waits below", async () => {
    const file = fileWith({
      name: "My details",
      rows: [
        [
          { v: "Name", s: YELLOW },
          { v: "Value", s: YELLOW },
        ],
        [null, { f: '""', v: "" }],
      ],
    });
    await backendOn(file).changeDetail({ kind: "add", name: "B", value: "" });
    const tab = await detailsTab(file);
    expect([tab.style(2, 1), tab.style(2, 2)]).toEqual([0, 0]);
    expect(tab.cell(2, 2)).toContain("<f>");
  });

  it("a new detail over the first cell of a filled-down formula leaves the others theirs", async () => {
    const down = (row: number) => ({
      f:
        row === 3
          ? `<f t="shared" ref="B3:B5" si="0">IF(D3="","",D3)</f>`
          : `<f t="shared" si="0"/>`,
      v: "",
    });
    const file = fileWith({
      name: "My details",
      rows: [
        ["Name", "Value"],
        ["Email", "a@b.example"],
        [null, down(3)],
        [null, down(4)],
        [null, down(5)],
      ],
    });
    await backendOn(file).changeDetail({ kind: "add", name: "B", value: "b" });
    const tab = await detailsTab(file);
    expect(tab.cell(3, 2)).not.toContain("<f");
    expect(tab.formula(4, 2)).toBe('IF(D4="","",D4)');
    expect(tab.formula(5, 2)).toBe('IF(D5="","",D5)');
  });

  it("drops a link to the old value, and keeps any other", async () => {
    const link = (ref: string, id: string) =>
      `<hyperlink ref="${ref}" r:id="${id}"/>`;
    const to = (id: string, target: string) => ({
      id,
      kind: "hyperlink",
      target,
      external: true,
    });
    const file = fileWith({
      name: "My details",
      rows: [
        ["Name", "Value"],
        ["Site", "https://old.example"],
        ["Blog", "text"],
      ],
      after: `<hyperlinks>${link("B2", "rId1")}${link("B3", "rId2")}</hyperlinks>`,
      rels: [
        to("rId1", "https://old.example/"),
        to("rId2", "https://elsewhere.example/"),
      ],
    });
    const backend = backendOn(file);
    await backend.changeDetail(set("Site", "https://new.example"));
    await backend.changeDetail(set("Blog", "other"));
    const links = (await detailsTab(file)).sheet.frame.child("hyperlinks");
    expect(links?.children.map((h) => h.attr("ref"))).toEqual(["B3"]);
  });

  it("says that a detail is no longer in the file", async () => {
    await expect(
      backendOn(fileWith(HAND)).changeDetail(set("GitHub", "x")),
    ).rejects.toMatchObject({
      code: "RowNotFound",
      message: "“GitHub” is no longer in your file.",
    });
  });

  it("tells the attempt before the file is replaced", async () => {
    const file = fileWith(HAND);
    const seen: [DetailAttempt, number][] = [];
    await backendOn(file).changeDetail(set("Email", "c@d.example"), {
      sending: async (attempt) => void seen.push([attempt, file.saves]),
    });
    expect(seen).toEqual([[{ value: "a@b.example" }, 0]]);
    expect(file.saves).toBe(1);
  });

  it("writes nothing when the attempt cannot be stored", async () => {
    const file = fileWith(HAND);
    await expect(
      backendOn(file).changeDetail(set("Email", "c@d.example"), {
        sending: () => Promise.reject(new Error("full")),
      }),
    ).rejects.toThrow("full");
    expect(file.saves).toBe(0);
  });

  it("does not add a detail twice when the answer was lost", async () => {
    const file = fileWith(HAND);
    const backend = backendOn(file);
    const add: DetailChange = { kind: "add", name: "Blog", value: "b" };
    let tried: DetailAttempt | undefined;
    const first = await backend.changeDetail(add, {
      sending: async (attempt) => void (tried = attempt),
    });
    const sent: DetailAttempt[] = [];
    const again = await backend.changeDetail(add, {
      tried,
      sending: async (attempt) => void sent.push(attempt),
    });
    expect(again).toEqual(first);
    expect([file.saves, sent]).toEqual([1, []]);
  });

  it("tells the new attempt when another program saved meanwhile", async () => {
    const file = fileWith(HAND);
    const theirs = structuredClone(HAND);
    must(theirs.rows)[1] = ["Email", "theirs@b.example"];
    file.beforeClose = () => file.change(trackerBook({ tabs: [theirs] }));
    const sent: string[] = [];
    await backendOn(file).changeDetail(set("Email", "c@d.example"), {
      sending: async (attempt) => void sent.push(attempt.value),
    });
    expect(sent).toEqual(["a@b.example", "theirs@b.example"]);
    expect([file.aborts, file.saves]).toEqual([1, 1]);
    expect((await open(file)).doc.tables.details?.[1]?.[1]).toBe("c@d.example");
  });

  it.each<[string, TrackerOptions]>([
    [
      "a job list",
      {
        main: { name: "My details" },
        without: ["Statuses", "Categories", "Settings"],
      },
    ],
    [
      "a chart or dialog",
      { tabs: [{ name: "My details", kind: "chartsheet" }] },
    ],
  ])("refuses %s in a tab named My details", async (kind, options) => {
    const file = new FakeFile(trackerBook(options));
    await expect(backendOn(file).load()).rejects.toThrow(
      `${kind} in a tab named “My details”`,
    );
    expect(file.saves).toBe(0);
  });
});

describe("ExcelBackend: Remove and Undo of a detail", () => {
  /** A row with everything a user can put on it. */
  const RICH: SheetSpec = {
    name: "My details",
    rows: [
      ["Name", "Value", "Own", "Sum"],
      ["Email", "a@b.example", "forms", 1],
      [
        { v: "Site", s: YELLOW },
        { v: "x.example", s: YELLOW },
        "own",
        { f: "D2+1", v: 2 },
      ],
      ["Blog", "b", "", { f: "D3+1", v: 3 }],
    ],
  };
  const values = (tab: Awaited<ReturnType<typeof detailsTab>>) =>
    tab.book.doc.tables.details ?? [];

  it("deletes the row, and the ones below move up", async () => {
    const file = fileWith(RICH);
    const { details } = await removeDetail(backendOn(file), "Site");
    expect(details.map((d) => d.name)).toEqual(["Email", "Blog"]);
    const tab = await detailsTab(file);
    expect(tab.book.doc.tables.details).toHaveLength(3);
    expect(values(tab)[2]?.[0]).toBe("Blog");
    expect(tab.cell(3, 4)).toContain("<f>#REF!+1</f>");
  });

  it("Undo gives the same line, own columns, formula and formats included", async () => {
    const file = fileWith(RICH);
    const before = values(await detailsTab(file));
    const backend = backendOn(file);
    const res = await removeDetail(backend, "Site");
    expect(res.removed).toMatchObject({ name: "Site", after: "Email" });
    await backend.changeDetail(undoOf(res));
    const tab = await detailsTab(file);
    expect(values(tab)).toEqual(before);
    expect(tab.cell(3, 4)).toContain("<f>D2+1</f>");
    expect(
      [1, 2].map((c) => tab.book.wb.styles.fillColor(tab.style(3, c))),
    ).toEqual(["#FFFF00", "#FFFF00"]);
  });

  it("without the copy, or with one it cannot read, Undo writes the name and the value", async () => {
    for (const data of [undefined, "[[1]]"]) {
      const file = fileWith(RICH);
      const backend = backendOn(file);
      const { removed } = await removeDetail(backend, "Site");
      const rest = { ...removed };
      delete rest.data;
      await backend.changeDetail({
        kind: "restore",
        ...rest,
        ...(data ? { data } : {}),
      });
      const tab = await detailsTab(file);
      expect(tab.book.doc.tables.details?.map((r) => r.slice(0, 3))).toEqual([
        ["Name", "Value", "Own"],
        ["Email", "a@b.example", "forms"],
        ["Site", "x.example"],
        ["Blog", "b", ""],
      ]);
    }
  });

  it("a row too large to keep comes back with its name and value", async () => {
    const file = fileWith({
      name: "My details",
      rows: [
        ["Name", "Value", "Own"],
        ["A", "1", "x".repeat(REMOVED_DATA_MAX)],
      ],
    });
    const { removed } = await removeDetail(backendOn(file), "A");
    expect(removed).not.toHaveProperty("data");
  });

  it("hands the row over before the file is replaced, anew when another program saved", async () => {
    const file = fileWith(RICH);
    const theirs = structuredClone(RICH);
    must(must(theirs.rows)[2])[2] = "theirs";
    file.beforeClose = () => file.change(trackerBook({ tabs: [theirs] }));
    const sent: [string, number][] = [];
    await backendOn(file).changeDetail(
      { kind: "remove", name: "Site" },
      {
        sending: async (a) =>
          void sent.push([must(a.removed?.data), file.saves]),
      },
    );
    expect(sent.map(([, saves]) => saves)).toEqual([0, 0]);
    expect(sent[0]?.[0]).toContain("own");
    expect(sent[1]?.[0]).toContain("theirs");
  });

  /** One formula fills C2:C3, so the rows it is on stay together. */
  const filled = (...names: string[]): SheetSpec => ({
    name: "My details",
    rows: [
      ["Name", "Value", "Both"],
      ...names.map((n, i) => [
        n,
        "1",
        i === 0 ? { f: `<f t="array" ref="C2:C3">A2:A3</f>`, v: "x" } : "x",
      ]),
    ],
  });

  it("a Remove that would harm the file is refused in words, and nothing is written", async () => {
    const file = fileWith(filled("A", "B"));
    const backend = backendOn(file);
    await backend.load();
    const { bytes } = file;
    const sent: DetailAttempt[] = [];
    await expect(
      backend.changeDetail(
        { kind: "remove", name: "B" },
        { sending: async (a) => void sent.push(a) },
      ),
    ).rejects.toMatchObject({
      code: "SchemaInvalid",
      message: `Can't remove “B”: the file contains a formula that fills several rows, which ${PRODUCT_NAME} can't keep safely. Delete the row in Excel.`,
    });
    expect([file.bytes, sent]).toEqual([bytes, []]);
    expect((await backend.load()).details).toHaveLength(2);
  });

  it("so is an Undo", async () => {
    const file = fileWith(RICH);
    const backend = backendOn(file);
    const res = await removeDetail(backend, "Site");
    file.change(trackerBook({ tabs: [filled("Email", "Blog")] }));
    await expect(backend.changeDetail(undoOf(res))).rejects.toMatchObject({
      code: "SchemaInvalid",
      message: `Can't put “Site” back: the file contains a formula that fills several rows, which ${PRODUCT_NAME} can't keep safely.`,
    });
    expect((await backend.load()).details).toHaveLength(2);
  });
});
