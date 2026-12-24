import { describe, expect, it } from "vitest";
import { CATEGORIES_TITLE, SEED_CATEGORIES } from "@/tracker/categories";
import { formattingVersion, ruleSpecs } from "@/tracker/colors";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { MARKER } from "@/tracker/formulas";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS, SETTING_KEYS } from "@/tracker/settings";
import { parseDocument } from "@/backends/ops/table-ops";
import { must } from "@@/test/helpers/must";
import { createWorkbook } from "./create";
import { isRowFrozen, LAST_ROW } from "./sheetfmt";
import { fillHexAt, stylesRoot, xfAt } from "./styles";
import { parsePart, readXlsx } from "./xlsx";
import {
  findTabs,
  readWorkbook,
  MAIN_TITLE,
  SETTINGS_TITLE,
  STATUSES_TITLE,
} from "./workbook";
import { attr, childrenNamed, find, rootOf } from "./xml";

const WIDTH = STANDARD_COLUMNS.length;
const STATUS_COL = STANDARD_COLUMNS.indexOf("Status");

describe("createWorkbook", () => {
  it("builds a workbook that parses as a tracker", async () => {
    const bytes = await createWorkbook({ statusMode: "single" });
    const { doc } = await readWorkbook(bytes);
    const parsed = parseDocument(doc);
    expect(parsed.rows).toEqual([]);
  });

  it("writes the four tabs with the seed tables", async () => {
    const bytes = await createWorkbook({ statusMode: "single" });
    const { doc, tabs, book } = await readWorkbook(bytes);
    expect(findTabs(book).main.title).toBe(MAIN_TITLE);
    expect(tabs.statuses?.title).toBe(STATUSES_TITLE);
    expect(tabs.categories?.title).toBe(CATEGORIES_TITLE);
    expect(tabs.settings?.title).toBe(SETTINGS_TITLE);
    expect(doc.tables.main[0]).toEqual([...STANDARD_COLUMNS]);
    expect(doc.tables.main).toHaveLength(1);
    // The Statuses tab holds the seed labels with their categories.
    expect(must(doc.tables.statuses)[0]).toEqual(["Label", "Category"]);
    expect(must(doc.tables.statuses)[1]).toEqual(["Saved", "Saved"]);
    expect(doc.tables.statuses).toHaveLength(1 + SEED_LABELS.length);
  });

  it("writes the Categories tab with the seed colours as fills", async () => {
    const bytes = await createWorkbook({ statusMode: "single" });
    const { doc, tabs, book } = await readWorkbook(bytes);
    expect(must(doc.tables.categories)[0]).toEqual([
      "Category",
      "Color",
      "Meaning",
    ]);
    SEED_CATEGORIES.forEach((cat, i) => {
      const row = must(doc.tables.categories?.[i + 1]);
      expect(row[0]).toBe(cat.name);
      expect(row[1]).toBe(cat.color ?? "");
      expect(fillHexAt(book, must(tabs.categories), i + 2, 1)).toBe(cat.color);
    });
  });

  it("writes the Settings tab with the seed settings and its own version", async () => {
    for (const [statusMode, written] of [
      ["single", "Single"],
      ["history", "History"],
    ] as const) {
      const bytes = await createWorkbook({ statusMode });
      const { doc } = await readWorkbook(bytes);
      const table = must(doc.tables.settings);
      const get = (key: string) => table.find((r) => r[0] === key)?.[1] ?? "";
      expect(get("Status mode")).toBe(written);
      for (const [key, value] of Object.entries(SEED_SETTINGS))
        expect(get(must(SETTING_KEYS[key as keyof typeof SETTING_KEYS]))).toBe(
          value,
        );
      expect(get("Formatting version")).toBe(
        formattingVersion(SEED_LABELS, STATUS_COL, SEED_CATEGORIES, WIDTH),
      );
    }
  });

  it("styles and freezes the header of every tab", async () => {
    const bytes = await createWorkbook({ statusMode: "single" });
    const { book, tabs } = await readWorkbook(bytes);
    const styles: string[] = [];
    for (const sheet of [
      tabs.main,
      tabs.statuses,
      tabs.categories,
      tabs.settings,
    ]) {
      const root = must(rootOf(parsePart(book, must(sheet).path) ?? []));
      const row = must(childrenNamed(must(find(root, "sheetData")), "row")[0]);
      styles.push(must(attr(must(childrenNamed(row, "c")[0]), "s")));
      expect(isRowFrozen(book, must(sheet))).toBe(true);
    }
    // Every header shares one format, and it is bold.
    expect(new Set(styles).size).toBe(1);
    const xf = must(xfAt(book, Number(must(styles[0]))));
    const fonts = childrenNamed(
      must(childrenNamed(stylesRoot(book), "fonts")[0]),
      "font",
    );
    expect(
      childrenNamed(must(fonts[Number(must(attr(xf, "fontId")))]), "b"),
    ).toHaveLength(1);
  });

  it("adds the filter over the full header of the main tab", async () => {
    const bytes = await createWorkbook({ statusMode: "single" });
    const { book, tabs } = await readWorkbook(bytes);
    const root = must(rootOf(parsePart(book, tabs.main.path) ?? []));
    expect(attr(must(find(root, "autoFilter")), "ref")).toBe(
      `A1:${String.fromCharCode(64 + WIDTH)}1`,
    );
  });

  it("drops the Status dropdown in history mode but keeps it in single mode", async () => {
    const single = await readXlsx(
      await createWorkbook({ statusMode: "single" }),
    );
    const history = await readXlsx(
      await createWorkbook({ statusMode: "history" }),
    );
    for (const [book, on] of [
      [single, true],
      [history, false],
    ] as const) {
      const tabs = findTabs(book);
      const root = must(rootOf(parsePart(book, tabs.main.path) ?? []));
      const dv = find(root, "dataValidation");
      if (on) {
        expect(dv).not.toBeNull();
        expect(attr(must(dv), "type")).toBe("list");
        expect(childrenNamed(must(dv), "formula1")[0]?.children).toMatchObject([
          { kind: "text", raw: `'${STATUSES_TITLE}'!$A$2:$A$${LAST_ROW}` },
        ]);
      } else {
        expect(dv).toBeNull();
      }
    }
  });

  it("points the Statuses category column at the Categories tab", async () => {
    const bytes = await createWorkbook({ statusMode: "single" });
    const { book, tabs } = await readWorkbook(bytes);
    const root = must(rootOf(parsePart(book, must(tabs.statuses).path) ?? []));
    const dv = must(find(root, "dataValidation"));
    expect(attr(dv, "type")).toBe("list");
    expect(childrenNamed(dv, "formula1")[0]?.children).toMatchObject([
      { kind: "text", raw: `'${CATEGORIES_TITLE}'!$A$2:$A$${LAST_ROW}` },
    ]);
  });

  it("writes one colour rule per category spec, each with the marker", async () => {
    const bytes = await createWorkbook({ statusMode: "single" });
    const { book, tabs } = await readWorkbook(bytes);
    const root = must(rootOf(parsePart(book, tabs.main.path) ?? []));
    const blocks = childrenNamed(root, "conditionalFormatting");
    const specs = ruleSpecs(SEED_LABELS, SEED_CATEGORIES);
    expect(blocks).toHaveLength(specs.length);
    const formulas = blocks
      .map((b) => must(childrenNamed(b, "cfRule")[0]))
      .map((r) =>
        must(childrenNamed(r, "formula")[0])
          .children.filter((c) => c.kind === "text")
          .map((c) => c.raw)
          .join(""),
      );
    for (const f of formulas) expect(f).toContain(MARKER);
    // The category rules match statuses case-insensitively.
    expect(formulas.join("\n")).toContain(",offer,");
  });

  it("survives a read-write round trip unchanged", async () => {
    const bytes = await createWorkbook({ statusMode: "single" });
    const { writeXlsx } = await import("./xlsx");
    const x = await readXlsx(bytes);
    const again = await readWorkbook(await writeXlsx(x));
    const first = await readWorkbook(bytes);
    expect(again.doc).toEqual(first.doc);
  });
});
