/**
 * The Excel-file backend contract suite (HLD §6.3) over a fake file, plus the
 * file-specific behaviour: formulas stop every physical move, a clean file is
 * never written, and refused writes surface as TrackerErrors.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { CATEGORIES_TITLE, normalizeHex } from "@/tracker/categories";
import { columnLetter, isOurFormula } from "@/tracker/formulas";
import { rowKey } from "@/tracker/keys";
import type { Cell, TrackerTables } from "@/tracker/parse";
import { runBackendContract } from "@@/test/contracts/backend/suite";
import { must } from "@@/test/helpers/must";
import { ExcelBackend } from "./backend";
import { createWorkbook } from "./create";
import type { ExcelFile } from "./file";
import { solidFillXfIndex } from "./styles";
import { setCellValue } from "./mutate";
import {
  cellEl,
  markDirty,
  readXlsx,
  sheetRoot,
  writeXlsx,
  xmlDecl,
  type Xlsx,
} from "./xlsx";
import { writeZip, type ZipEntry } from "./zip";
import {
  childrenNamed,
  element,
  escapeAttr,
  escapeText,
  setAttr,
  setText,
  textOf,
} from "./xml";
import {
  findTabs,
  MAIN_TITLE,
  readWorkbook,
  SETTINGS_TITLE,
  STATUSES_TITLE,
  type WorkbookTabs,
} from "./workbook";

afterEach(() => {
  vi.restoreAllMocks();
});

/** The file seam over an in-memory byte array, with fault injection. */
class FakeFile implements ExcelFile {
  readonly name = "Job tracker.xlsx";
  bytes: Uint8Array;
  reads = 0;
  writes = 0;
  failRead: Error | null = null;
  failWrite: Error | null = null;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  async read(): Promise<Uint8Array> {
    this.reads++;
    if (this.failRead !== null) throw this.failRead;
    return this.bytes;
  }

  async write(bytes: Uint8Array): Promise<void> {
    this.writes++;
    if (this.failWrite !== null) throw this.failWrite;
    this.bytes = bytes;
  }
}

// ---- the workbook fixture ----

const enc = new TextEncoder();
const DECL = xmlDecl().raw;
const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const PKG_NS = "http://schemas.openxmlformats.org/package/2006/content-types";
const REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const DOC_TYPE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

interface BuildOptions {
  /** Rules that are not ours (formula or description), stored first. */
  userRules?: string[];
  /** Stale rules of ours (formulas carrying the marker). */
  ourRules?: string[];
  /** "rowIndex:columnIndex" (0-based) of main-tab formula cells. */
  formulas?: string[];
  /** Adds a chart part to the package (position-dependent content). */
  chart?: boolean;
  /** Adds a defined name over the main sheet. */
  namedRange?: string;
}

function cellXml(ref: string, value: Cell, formula: boolean): string {
  if (formula) return `<c r="${ref}"><f>${escapeText("A1&B1")}</f></c>`;
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "number") return `<c r="${ref}"><v>${value}</v></c>`;
  if (typeof value === "boolean")
    return `<c r="${ref}" t="b"><v>${value ? "1" : "0"}</v></c>`;
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeText(value)}</t></is></c>`;
}

function sheetXml(table: Cell[][], formulaKeys: Set<string>): string {
  const rows = table
    .map((row, r) => {
      const cells = row
        .map((v, c) =>
          cellXml(
            `${columnLetter(c)}${r + 1}`,
            v,
            formulaKeys.has(`${r}:${c}`),
          ),
        )
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  return `${DECL}<worksheet xmlns="${NS}"><sheetData>${rows}</sheetData></worksheet>`;
}

/**
 * Builds a workbook holding `tables` (a sheet per present table), the seed's
 * Categories colours as fills and the rules as conditional-format blocks on
 * the main sheet — the shape a real file downloaded from a Sheet has.
 */
async function buildWorkbook(
  tables: TrackerTables,
  opts: BuildOptions = {},
): Promise<Uint8Array> {
  const formulaKeys = new Set(opts.formulas ?? []);
  const specs: { title: string; table: Cell[][] }[] = [
    { title: MAIN_TITLE, table: tables.main ?? [] },
  ];
  for (const [key, title] of [
    ["statuses", STATUSES_TITLE],
    ["settings", SETTINGS_TITLE],
    ["categories", CATEGORIES_TITLE],
  ] as const) {
    const t = tables[key];
    if (t === undefined) continue;
    // The colour column is never text: it is painted as fills below.
    specs.push({
      title,
      table:
        key === "categories"
          ? t.map((row, i) =>
              i === 0 ? row : [row[0] ?? "", "", row[2] ?? ""],
            )
          : t,
    });
  }
  const part = (name: string, content: string): ZipEntry => ({
    name,
    bytes: enc.encode(content),
  });
  const contentTypes =
    DECL +
    `<Types xmlns="${PKG_NS}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${specs
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join(
        "",
      )}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;
  const workbook =
    DECL +
    `<workbook xmlns="${NS}" xmlns:r="${DOC_TYPE}"><bookViews><workbookView/></bookViews><sheets>${specs
      .map(
        (s, i) =>
          `<sheet name="${escapeAttr(s.title)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
      )
      .join(
        "",
      )}</sheets>${opts.namedRange === undefined ? "" : `<definedNames><definedName name="TrackerRows">${escapeAttr(opts.namedRange)}</definedName></definedNames>`}</workbook>`;
  const rels =
    DECL +
    `<Relationships xmlns="${REL_NS}">${specs
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="${DOC_TYPE}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join(
        "",
      )}<Relationship Id="rId${specs.length + 1}" Type="${DOC_TYPE}/styles" Target="styles.xml"/></Relationships>`;
  const styles =
    DECL +
    `<styleSheet xmlns="${NS}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/></styleSheet>`;
  const bytes = await writeZip([
    part("[Content_Types].xml", contentTypes),
    part(
      "_rels/.rels",
      DECL +
        `<Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${DOC_TYPE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    part("xl/workbook.xml", workbook),
    part("xl/_rels/workbook.xml.rels", rels),
    part("xl/styles.xml", styles),
    ...specs.map((s, i) =>
      part(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.table, formulaKeys)),
    ),
    ...(opts.chart === true
      ? [
          part(
            "xl/charts/chart1.xml",
            `<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart"/>`,
          ),
        ]
      : []),
  ]);
  const book = await readXlsx(bytes);
  const tabs = findTabs(book);
  const catTable = tables.categories;
  if (catTable !== undefined && tabs.categories !== undefined) {
    for (let i = 1; i < catTable.length; i++) {
      const hex = normalizeHex(String(catTable[i]?.[1] ?? ""));
      setCellValue(book, tabs.categories, i + 1, 1, null);
      const cell = cellEl(book, tabs.categories, i + 1, 1);
      if (cell !== null && hex !== null)
        setAttr(cell, "s", String(solidFillXfIndex(book, hex)));
      markDirty(book, tabs.categories.path);
    }
  }
  const rules = [...(opts.userRules ?? []), ...(opts.ourRules ?? [])];
  if (rules.length > 0) {
    const root = sheetRoot(book, tabs.main);
    rules.forEach((f, i) => {
      const block = element("conditionalFormatting");
      setAttr(block, "sqref", "A1:A1048576");
      const rule = element("cfRule");
      setAttr(rule, "type", "expression");
      setAttr(rule, "dxfId", "0");
      setAttr(rule, "priority", String(i + 1));
      const formula = element("formula");
      setText(formula, f.startsWith("=") ? f.slice(1) : f);
      rule.children.push(formula);
      block.children.push(rule);
      root.children.push(block);
    });
    markDirty(book, tabs.main.path);
  }
  return writeXlsx(book);
}

/** The stored colour-rule formulas of the main sheet, in order. */
function ruleFormulasOf(book: Xlsx, tabs: WorkbookTabs): string[] {
  const root = sheetRoot(book, tabs.main);
  const out: string[] = [];
  for (const block of childrenNamed(root, "conditionalFormatting"))
    for (const rule of childrenNamed(block, "cfRule")) {
      const f = childrenNamed(rule, "formula")[0];
      if (f !== undefined) out.push(textOf(f));
    }
  return out;
}

runBackendContract("excel-file", async (seed) => {
  const file = new FakeFile(
    await buildWorkbook(seed.tables, {
      ...(seed.userRules ? { userRules: seed.userRules } : {}),
      ...(seed.ourRules ? { ourRules: seed.ourRules } : {}),
      ...(seed.formulas ? { formulas: seed.formulas } : {}),
    }),
  );
  // Formatting on load is tested below; sorting on load is part of the contract.
  const backend = new ExcelBackend(file, {
    today: () => seed.today,
    formatOnLoad: false,
    sortOnLoad: true,
  });
  return {
    backend,
    read: async () => (await readWorkbook(file.bytes)).doc.tables,
    readRules: async () => {
      const state = await readWorkbook(file.bytes);
      const formulas = ruleFormulasOf(state.book, state.tabs);
      return {
        ours: formulas.filter(isOurFormula).length,
        user: formulas.filter((f) => !isOurFormula(f)),
      };
    },
  };
});

// ---- file-specific behaviour ----

describe("formulas stop every physical move (PRD §5)", () => {
  const withFormula = async (formulas: string[]): Promise<FakeFile> =>
    new FakeFile(
      await buildWorkbook(
        {
          main: [
            ["Company", "Title", "Status", "Added on", "Updated on"],
            ["Globex", "Designer", "Offer", "2026-03-01", "2026-03-02"],
            ["Acme", "Engineer", "Applied", "2026-03-01", "2026-03-01"],
          ],
        },
        { formulas },
      ),
    );

  it("insertRow appends after the last row instead of sorting", async () => {
    const file = await withFormula(["1:3"]);
    const backend = new ExcelBackend(file, { today: () => "2026-03-15" });
    const ref = await backend.insertRow({
      company: "Umbrella",
      title: "Researcher",
      status: "Offer",
    });
    expect(ref.rowNumber).toBe(4);
    const t = await readWorkbook(file.bytes);
    expect(t.doc.tables.main.map((r) => r[0])).toEqual([
      "Company",
      "Globex",
      "Acme",
      "Umbrella",
    ]);
  });

  it("charts and defined names stop the moves too (PRD §5 references)", async () => {
    const tables = {
      main: [
        ["Company", "Title", "Status", "Added on", "Updated on"],
        ["Globex", "Designer", "Offer", "2026-03-01", "2026-03-02"],
        ["Acme", "Engineer", "Applied", "2026-03-01", "2026-03-01"],
      ],
    };
    const chart = new FakeFile(await buildWorkbook(tables, { chart: true }));
    const chartBackend = new ExcelBackend(chart, { today: () => "2026-03-15" });
    const chartRef = await chartBackend.insertRow({
      company: "Umbrella",
      title: "Researcher",
      status: "Offer",
    });
    expect(chartRef.rowNumber).toBe(4);
    expect((await chartBackend.load()).rows.map((r) => r.company)).toEqual([
      "Globex",
      "Acme",
      "Umbrella",
    ]);
    const named = new FakeFile(
      await buildWorkbook(tables, { namedRange: "Tracker!$A$1:$A$100" }),
    );
    const namedBackend = new ExcelBackend(named, { today: () => "2026-03-15" });
    const res = await namedBackend.setStatus(
      { key: rowKey("Globex", "Designer"), rowNumber: 2 },
      "Applied",
      ["Offer"],
    );
    expect(res.ref.rowNumber).toBe(2);
    expect((await namedBackend.load()).rows.map((r) => r.company)).toEqual([
      "Globex",
      "Acme",
    ]);
  });

  it("setStatus and load leave the rows where they are", async () => {
    const file = await withFormula(["1:3"]);
    const backend = new ExcelBackend(file, { today: () => "2026-03-15" });
    const res = await backend.setStatus(
      { key: rowKey("Globex", "Designer"), rowNumber: 2 },
      "Applied",
      ["Offer"],
    );
    expect(res.ref.rowNumber).toBe(2);
    const loaded = await backend.load();
    expect(loaded.rows.map((r) => r.company)).toEqual(["Globex", "Acme"]);
  });
});

describe("a clean file is never written (PRD §5)", () => {
  it("a created workbook loads with format and sort on, writing nothing", async () => {
    const bytes = await createWorkbook({ statusMode: "single" });
    const file = new FakeFile(bytes);
    const backend = new ExcelBackend(file, { today: () => "2026-03-15" });
    const { rows } = await backend.load();
    expect(rows).toHaveLength(0);
    expect(file.writes).toBe(0);
  });
});

describe("load formats and sorts (PRD §5)", () => {
  it("formats a file whose Formatting version is stale and reports the seeded model", async () => {
    const bytes = await buildWorkbook({
      main: [
        ["Company", "Title", "Status"],
        ["Globex", "Designer", "Offer"],
      ],
    });
    const file = new FakeFile(bytes);
    const backend = new ExcelBackend(file, { today: () => "2026-03-15" });
    const { schema } = await backend.load();
    expect(schema.labels.length).toBeGreaterThan(0);
    const state = await readWorkbook(file.bytes);
    expect(
      state.doc.tables.settings.some(
        (r) => String(r[0]) === "Formatting version",
      ),
    ).toBe(true);
    expect(file.writes).toBe(1);
  });

  it("a refused formatting write is reported once and not retried", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const bytes = await buildWorkbook({
      main: [
        ["Company", "Title", "Status"],
        ["Globex", "Designer", "Offer"],
      ],
    });
    const file = new FakeFile(bytes);
    const denied = new Error("denied");
    denied.name = "NotAllowedError";
    file.failWrite = denied;
    const backend = new ExcelBackend(file, { today: () => "2026-03-15" });
    const first = await backend.load();
    expect(first.writeRefused).toBe(true);
    expect(first.rows).toHaveLength(1);
    file.failWrite = null;
    const before = file.writes;
    await backend.load();
    expect(file.writes).toBe(before); // formatOnLoad stopped after the refusal
  });
});

describe("write and read failures surface as TrackerErrors (PRD §7)", () => {
  it("a withdrawn access on write becomes NoFileAccess", async () => {
    const file = new FakeFile(
      await buildWorkbook({
        main: [
          ["Company", "Title", "Status", "Notes"],
          ["Globex", "Designer", "Offer", ""],
        ],
      }),
    );
    const denied = new Error("denied");
    denied.name = "NotAllowedError";
    file.failWrite = denied;
    const backend = new ExcelBackend(file, { today: () => "2026-03-15" });
    await expect(
      backend.updateCells(
        { key: rowKey("Globex", "Designer"), rowNumber: 2 },
        { Notes: "x" },
        {},
      ),
    ).rejects.toMatchObject({ code: "NoFileAccess" });
  });

  it("a missing file on read becomes NotFound with the moved reason", async () => {
    const file = new FakeFile(new Uint8Array());
    const gone = new Error("gone");
    gone.name = "NotFoundError";
    file.failRead = gone;
    const backend = new ExcelBackend(file);
    await expect(backend.load()).rejects.toMatchObject({
      code: "NotFound",
      message: `Can't use "${file.name}": it was moved, renamed or deleted.`,
    });
  });

  it("ensureFormatting refuses a file with a formula in a side tab", async () => {
    const bytes = await buildWorkbook({
      main: [
        ["Company", "Title", "Status"],
        ["Globex", "Designer", "Offer"],
      ],
      settings: [["Key", "Value"]],
    });
    // Paint a formula into the Settings sheet after building.
    const book = await readXlsx(bytes);
    const tabs = findTabs(book);
    const settings = must(tabs.settings);
    setCellValue(book, settings, 2, 1, null);
    const cell = cellEl(book, settings, 2, 1);
    const f = element("f");
    setText(f, "1+1");
    cell?.children.push(f);
    const file = new FakeFile(await writeXlsx(book));
    const backend = new ExcelBackend(file);
    await expect(backend.ensureFormatting()).rejects.toMatchObject({
      code: "SchemaInvalid",
      message: `"${file.name}" contains Settings, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    });
  });
});
