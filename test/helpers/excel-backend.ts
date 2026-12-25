import {
  ExcelBackend,
  type ExcelBackendOptions,
} from "@/backends/excel-file/backend";
import { ourRules, paintCategories } from "@/backends/excel-file/rules";
import { Workbook } from "@/backends/excel-file/book/workbook";
import { TrackerFile } from "@/backends/excel-file/file";
import {
  child,
  childrenOf,
  escapeXml,
  textOf,
} from "@/backends/excel-file/container/xml";
import { parseCategories } from "@/tracker/categories";
import type { TrackerTables } from "@/tracker/parse";
import { isOurFormula } from "@/tracker/formulas";
import {
  fakeFileHandle,
  fakeHandleStore,
  type FakeFileHandle,
} from "../fakes/file-handle";
import { partsOf, workbookParts, zipOf, type PlainSheet } from "./xlsx";
import { baseTables } from "../contracts/backend/harness";

/** A workbook's content as a contract seed (HLD §6.3): tables, rules and formulas of the Tracker tab. */
export interface ExcelSeed {
  tables: TrackerTables;
  /** The backend's "today" (default 2026-03-15). */
  today?: string;
  /** Conditional-format formulas that are not ours, in order. */
  userRules?: string[];
  /** Our colour rules as stored (stale or current), in order. */
  ourRules?: string[];
  /** "row:col" (0-based, header row 0) of Tracker cells that hold a formula. */
  formulas?: string[];
}

export interface ExcelHarness {
  backend: ExcelBackend;
  handle: FakeFileHandle;
  file: TrackerFile;
  /** The stored tables, re-read from the file; categories hold each fill as "#RRGGBB". */
  read(): Promise<TrackerTables>;
  /** Our colour rules and the others, as stored. */
  readRules(): Promise<{ ours: number; user: string[] }>;
}

const FILE_ID = "f1";

/** The conditional formats of the Tracker tab: user rules first, then ours. */
function rulesXml(seed: ExcelSeed): string {
  const formulas = [...(seed.userRules ?? []), ...(seed.ourRules ?? [])];
  if (formulas.length === 0) return "";
  const rules = formulas
    .map(
      (f, i) =>
        `<cfRule type="expression" priority="${i + 1}"><formula>${escapeXml(f)}</formula></cfRule>`,
    )
    .join("");
  return `<conditionalFormatting sqref="A1:H1048576">${rules}</conditionalFormatting>`;
}

/** The workbook bytes of a seed: the Tracker tab, the side tabs that the seed has, rules, fills and formulas. */
export async function workbookBytes(seed: ExcelSeed): Promise<Uint8Array> {
  const t = seed.tables;
  const sheets: PlainSheet[] = [
    { title: "Tracker", rows: t.main, extra: rulesXml(seed) },
  ];
  if (t.statuses) sheets.push({ title: "Statuses", rows: t.statuses });
  if (t.settings) sheets.push({ title: "Settings", rows: t.settings });
  if (t.categories) {
    // Colours live in the fills: the text of column B is blanked and painted below.
    const rows = t.categories.map((row, i) =>
      i === 0 ? row : [row[0] ?? null, null, row[2] ?? null],
    );
    sheets.push({ title: "Categories", rows });
  }
  const book = await Workbook.open(await zipOf(workbookParts({ sheets })));
  const categories = book.tab("Categories");
  if (categories && t.categories)
    paintCategories(book, categories, parseCategories(t.categories));
  for (const key of seed.formulas ?? []) {
    const [r = 0, c = 0] = key.split(":").map(Number);
    const cell = book.main().cell(r, c);
    if (cell) {
      cell.children.unshift(book.main().el("f", {}, [escapeXml("A1&B1")]));
      book.main().touch();
    }
  }
  return book.save();
}

/** The base workbook with a pivot table whose output sits on the Tracker tab, at K2:L5. */
export async function pivotOnTrackerBytes(): Promise<Uint8Array> {
  const parts = await partsOf(await workbookBytes({ tables: baseTables() }));
  parts["xl/worksheets/_rels/sheet1.xml.rels"] =
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotTable" Target="../pivotTables/pivotTable1.xml"/></Relationships>';
  parts["xl/pivotTables/pivotTable1.xml"] =
    '<pivotTableDefinition xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><location ref="K2:L5" firstHeaderRow="1" firstDataRow="1" firstDataCol="1"/></pivotTableDefinition>';
  return zipOf(parts);
}

/** The stored tables of a workbook, as the contract reads them. */
export async function readTables(bytes: Uint8Array): Promise<TrackerTables> {
  const book = await Workbook.open(bytes);
  const out: TrackerTables = { main: book.main().table() };
  const statuses = book.tab("Statuses");
  const settings = book.tab("Settings");
  const categories = book.tab("Categories");
  if (statuses) out.statuses = statuses.table();
  if (settings) out.settings = settings.table();
  if (categories) {
    out.categories = categories
      .table()
      .map((row, i) =>
        i === 0
          ? row
          : [
              row[0] ?? null,
              book.styles.fillHex(categories.styleAt(i, 1)) ?? "",
              row[2] ?? null,
            ],
      );
  }
  return out;
}

/** A backend on an in-memory file holding the seed, with the file behind it. */
export async function excelHarness(
  seed: ExcelSeed,
  opts: ExcelBackendOptions = {},
): Promise<ExcelHarness> {
  const bytes = await workbookBytes(seed);
  const handle = fakeFileHandle({ name: "tracker.xlsx", bytes });
  const file = new TrackerFile(fakeHandleStore({ [FILE_ID]: handle }), FILE_ID);
  const backend = new ExcelBackend(file, {
    today: () => seed.today ?? "2026-03-15",
    ...opts,
  });
  return {
    backend,
    handle,
    file,
    read: () => readTables(handle.bytes()),
    async readRules() {
      const book = await Workbook.open(handle.bytes());
      const all = childrenOf(book.main().root, "conditionalFormatting")
        .flatMap((cf) => childrenOf(cf, "cfRule"))
        .map((r) => {
          const f = child(r, "formula");
          return f ? textOf(f) : "";
        });
      return {
        ours: ourRules(book).length,
        user: all.filter((f) => !isOurFormula(f)),
      };
    },
  };
}
