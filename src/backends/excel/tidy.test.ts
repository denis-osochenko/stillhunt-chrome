import { describe, expect, it } from "vitest";
import { makeBook } from "@@/test/fakes/excel/make-book";
import {
  googleDownload,
  JOBS,
  trackerBook,
  type TrackerOptions,
} from "@@/test/fakes/excel/tracker-book";
import { checkXlsx } from "@@/test/helpers/check-xlsx";
import { must } from "@@/test/helpers/must";
import { SEED_LABELS } from "@/tracker/labels";
import { parseSettings } from "@/tracker/tabs";
import { parseDocument } from "../ops/table-ops";
import { Book } from "./book";
import { newTrackerBytes } from "./template";
import { tidy } from "./tidy";

/** Tidies the file: what was written, and that a second look finds nothing. */
async function tidied(bytes: Uint8Array): Promise<Book> {
  const book = await Book.open(bytes);
  tidy(book);
  if (!book.changed) return book;
  const out = await book.bytes();
  expect(checkXlsx(out)).toEqual([]);
  const next = await Book.open(out);
  tidy(next);
  expect(next.changed).toBe(false);
  return next;
}
/** A tidy file, then changed by `disturb`. */
async function disturbed(disturb: (b: Book) => void): Promise<Uint8Array> {
  const book = await tidied(trackerBook({ mode: "single" }));
  book.edit(() => disturb(book));
  return book.bytes();
}
const wrote = async (bytes: Uint8Array): Promise<boolean> => {
  const book = await Book.open(bytes);
  tidy(book);
  return book.changed;
};
const companies = (b: Book) => b.doc.tables.main.slice(1).map((r) => r[0]);
const frameXml = (b: Book) => b.mainSheet.frame.src;

describe("tidy", () => {
  it("leaves a tidy file alone", async () => {
    expect(await wrote(await disturbed(() => undefined))).toBe(false);
    expect(await wrote(await newTrackerBytes("single"))).toBe(false);
  });

  it("puts rows in order", async () => {
    const jobs = [...JOBS].reverse();
    const book = await tidied(trackerBook({ jobs }));
    expect(companies(book)).toEqual(["Globex", "Acme", "Hooli", "Initech"]);
  });

  it.each(["Statuses", "Categories", "Settings"] as const)(
    "adds a missing %s tab",
    async (tab) => {
      const book = await tidied(trackerBook({ without: [tab] }));
      expect(book.wb.tabs.map((t) => t.title)).toContain(tab);
      const { schema } = parseDocument(book.doc);
      expect(schema.labels).toEqual(SEED_LABELS);
      expect(schema.categories.filter((c) => c.color)).toHaveLength(4);
    },
  );

  it("fills a blank tab and leaves one with only a header", async () => {
    const book = await tidied(
      trackerBook({ statuses: { rows: [["Label", "Category"]] } }),
    );
    expect(book.doc.tables.statuses).toEqual([["Label", "Category"]]);
    const blank = await tidied(trackerBook({ statuses: { rows: [] } }));
    expect(blank.doc.tables.statuses).toHaveLength(17);
  });

  it("each kind of disorder alone causes a write", async () => {
    const cases: [string, (b: Book) => void][] = [
      [
        "a colour",
        (b) =>
          b.apply({
            sides: {
              categories: b.doc.tables.categories.map((r) =>
                r[0] === "Offer" ? ["Offer", "#00FF00", r[2] ?? ""] : r,
              ),
            },
          }),
      ],
      [
        "a label",
        (b) =>
          b.apply({
            sides: {
              statuses: [...b.doc.tables.statuses, ["Ghosted", "Closed"]],
            },
          }),
      ],
      [
        "the version",
        (b) =>
          b.apply({
            sides: {
              settings: b.doc.tables.settings.map((r) =>
                r[0] === "Formatting version" ? [r[0], "old"] : r,
              ),
            },
          }),
      ],
      [
        "a rule",
        (b) =>
          b.mainSheet.remove([
            must(b.mainSheet.frame.child("conditionalFormatting")),
          ]),
      ],
      [
        "a dropdown",
        (b) =>
          b.mainSheet.remove([
            must(b.mainSheet.frame.child("dataValidations")),
          ]),
      ],
    ];
    for (const [name, disturb] of cases)
      expect([name, await wrote(await disturbed(disturb))]).toEqual([
        name,
        true,
      ]);
  });

  it("a file without Company, Title or Status", async () => {
    for (const header of [["Name", "Title"], ["Company"]])
      expect(
        await wrote(makeBook({ sheets: [{ name: "X", rows: [header] }] })),
      ).toBe(false);
    const book = await tidied(
      makeBook({ sheets: [{ name: "X", rows: [["Company", "Title"]] }] }),
    );
    expect(book.doc.tables.statuses).toHaveLength(17);
    expect(frameXml(book)).not.toContain("conditionalFormatting");
  });
});

describe("a download from Google Sheets", () => {
  it.each(["single", "history"] as const)(
    "keeps labels, colours and settings, and gets our rules once (%s)",
    async (mode) => {
      const labels = [...SEED_LABELS, { label: "Ghosted", category: "Closed" }];
      const o: TrackerOptions = { mode, labels };
      const before = parseDocument((await Book.open(googleDownload(o))).doc);
      const book = await tidied(googleDownload(o));
      const { schema, rows } = parseDocument(book.doc);
      expect(schema).toEqual(before.schema);
      expect(rows).toEqual(before.rows);
      expect(schema.statusMode).toBe(mode);
      expect(frameXml(book).match(/<cfRule/g)).toHaveLength(4);
      expect(frameXml(book)).toContain("ISNUMBER(FIND(");
      expect(frameXml(book)).not.toContain("$A$1000");
      expect(
        parseSettings(book.doc.tables.settings).formattingVersion,
      ).toBeDefined();
    },
  );
});
