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
import { solidFillXfIndex, xfAt, xfIsDate } from "./styles";
import { isLocalDate } from "./format";
import { setCellValue } from "./mutate";
import {
  cellEl,
  markDirty,
  parsePart,
  readXlsx,
  sheetRoot,
  writeXlsx,
  xmlDecl,
  type Xlsx,
} from "./xlsx";
import { writeZip, type ZipEntry } from "./zip";
import {
  attr,
  childrenNamed,
  element,
  escapeAttr,
  escapeText,
  findAll,
  find,
  rootOf,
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
  /** Uses Excel's own `_xlnm.` name for the defined name instead of a user one. */
  builtinName?: boolean;
  /** Anchors a hyperlink and a merged range on the main sheet's row 2. */
  links?: boolean;
  /** Adds a comments part anchored on the main sheet's row 2. */
  comments?: boolean;
}

function cellXml(ref: string, value: Cell, formula: boolean): string {
  if (formula) return `<c r="${ref}"><f>${escapeText("A1&B1")}</f></c>`;
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "number") return `<c r="${ref}"><v>${value}</v></c>`;
  if (typeof value === "boolean")
    return `<c r="${ref}" t="b"><v>${value ? "1" : "0"}</v></c>`;
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeText(value)}</t></is></c>`;
}

function sheetXml(
  table: Cell[][],
  formulaKeys: Set<string>,
  extra = "",
): string {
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
  return `${DECL}<worksheet xmlns="${NS}"><sheetData>${rows}</sheetData>${extra}</worksheet>`;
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
      )}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${opts.comments === true ? '<Override PartName="/xl/comments1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/>' : ""}</Types>`;
  const workbook =
    DECL +
    `<workbook xmlns="${NS}" xmlns:r="${DOC_TYPE}"><bookViews><workbookView/></bookViews><sheets>${specs
      .map(
        (s, i) =>
          `<sheet name="${escapeAttr(s.title)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
      )
      .join(
        "",
      )}</sheets>${opts.namedRange === undefined ? "" : `<definedNames><definedName name="${opts.builtinName === true ? "_xlnm._FilterDatabase" : "TrackerRows"}">${escapeAttr(opts.namedRange)}</definedName></definedNames>`}</workbook>`;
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
      part(
        `xl/worksheets/sheet${i + 1}.xml`,
        sheetXml(
          s.table,
          formulaKeys,
          i === 0 && opts.links === true
            ? '<hyperlinks><hyperlink ref="A2" location="A1"/></hyperlinks><mergeCells count="1"><mergeCell ref="B2:C2"/></mergeCells>'
            : "",
        ),
      ),
    ),
    ...(opts.comments === true
      ? [
          part(
            "xl/comments1.xml",
            DECL +
              `<comments xmlns="${NS}"><commentList><comment ref="A2" authorId="0"><text><t xml:space="preserve">note on the first job</t></text></comment></commentList></comments>`,
          ),
          part(
            "xl/worksheets/_rels/sheet1.xml.rels",
            DECL +
              `<Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${DOC_TYPE}/comments" Target="../comments1.xml"/></Relationships>`,
          ),
        ]
      : []),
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

describe("references stop every move that would break them (PRD §5)", () => {
  const REFUSAL = (what: string): string =>
    `"Job tracker.xlsx" contains ${what}, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`;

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

  it("insertRow refuses when the new row would sort above an existing one", async () => {
    const file = await withFormula(["1:3"]);
    const backend = new ExcelBackend(file, { today: () => "2026-03-15" });
    await expect(
      backend.insertRow({
        company: "Umbrella",
        title: "Researcher",
        status: "Offer",
      }),
    ).rejects.toMatchObject({
      code: "SchemaInvalid",
      message: REFUSAL("formulas"),
    });
    expect(file.writes).toBe(0); // nothing was written
  });

  it("insertRow appends when the new row lands after the last one", async () => {
    const file = new FakeFile(
      await buildWorkbook(
        {
          main: [
            ["Company", "Title", "Status", "Added on", "Updated on"],
            ["Globex", "Designer", "Offer", "2026-03-01", "2026-03-02"],
            ["Acme", "Engineer", "Saved", "2026-03-01", "2026-03-01"],
          ],
        },
        { formulas: ["1:3"] },
      ),
    );
    const backend = new ExcelBackend(file, { today: () => "2026-03-15" });
    const ref = await backend.insertRow({
      company: "Umbrella",
      title: "Researcher",
      status: "Applied",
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

  it("charts and defined names stop the moves too", async () => {
    const tables = {
      main: [
        ["Company", "Title", "Status", "Added on", "Updated on"],
        ["Globex", "Designer", "Offer", "2026-03-01", "2026-03-02"],
        ["Acme", "Engineer", "Applied", "2026-03-01", "2026-03-01"],
      ],
    };
    const chart = new FakeFile(await buildWorkbook(tables, { chart: true }));
    const chartBackend = new ExcelBackend(chart, { today: () => "2026-03-15" });
    await expect(
      chartBackend.insertRow({
        company: "Umbrella",
        title: "Researcher",
        status: "Offer",
      }),
    ).rejects.toMatchObject({
      code: "SchemaInvalid",
      message: REFUSAL("charts"),
    });
    const named = new FakeFile(
      await buildWorkbook(tables, { namedRange: "Tracker!$A$1:$A$100" }),
    );
    const namedBackend = new ExcelBackend(named, { today: () => "2026-03-15" });
    await expect(
      namedBackend.setStatus(
        { key: rowKey("Acme", "Engineer"), rowNumber: 3 },
        "Offer",
        ["Applied"],
      ),
    ).rejects.toMatchObject({
      code: "SchemaInvalid",
      message: REFUSAL("named ranges"),
    });
    expect(named.writes).toBe(0);
  });

  it("a built-in name does not stop the moves (PRD §5 references)", async () => {
    const file = new FakeFile(
      await buildWorkbook(
        {
          main: [
            ["Company", "Title", "Status", "Added on", "Updated on"],
            ["Globex", "Designer", "Offer", "2026-03-01", "2026-03-02"],
            ["Acme", "Engineer", "Applied", "2026-03-01", "2026-03-01"],
          ],
        },
        { namedRange: "Tracker!$A$1:$A$100", builtinName: true },
      ),
    );
    const backend = new ExcelBackend(file, { today: () => "2026-03-15" });
    const ref = await backend.insertRow({
      company: "Umbrella",
      title: "Researcher",
      status: "Offer",
    });
    expect(ref.rowNumber).toBe(2);
    const t = await readWorkbook(file.bytes);
    expect(t.doc.tables.main.map((r) => r[0])).toEqual([
      "Company",
      "Umbrella",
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

  it("setStatus refuses when the new status re-sorts the rows", async () => {
    const file = await withFormula(["1:3"]);
    const backend = new ExcelBackend(file, { today: () => "2026-03-15" });
    await expect(
      backend.setStatus(
        { key: rowKey("Acme", "Engineer"), rowNumber: 3 },
        "Offer",
        ["Applied"],
      ),
    ).rejects.toMatchObject({
      code: "SchemaInvalid",
      message: REFUSAL("formulas"),
    });
    expect(file.writes).toBe(0);
  });

  it("load refuses a formulas file whose rows are out of order", async () => {
    const file = new FakeFile(
      await buildWorkbook(
        {
          main: [
            ["Company", "Title", "Status", "Added on", "Updated on"],
            ["Globex", "Designer", "Applied", "2026-03-01", "2026-03-01"],
            ["Acme", "Engineer", "Offer", "2026-03-01", "2026-03-02"],
          ],
        },
        { formulas: ["1:3"] },
      ),
    );
    const backend = new ExcelBackend(file, {
      today: () => "2026-03-15",
      formatOnLoad: false,
      sortOnLoad: true,
    });
    await expect(backend.load()).rejects.toMatchObject({
      code: "SchemaInvalid",
      message: REFUSAL("formulas"),
    });
  });
});

describe("row moves carry links and comments along (PRD §5)", () => {
  const anchored = async (): Promise<FakeFile> =>
    new FakeFile(
      await buildWorkbook(
        {
          main: [
            ["Company", "Title", "Status", "Added on", "Updated on"],
            ["Globex", "Designer", "Offer", "2026-03-01", "2026-03-02"],
            ["Acme", "Engineer", "Applied", "2026-03-01", "2026-03-01"],
          ],
        },
        { links: true, comments: true },
      ),
    );

  /** The anchors of the main sheet: hyperlink, merged range and comment refs. */
  const anchorsOf = async (bytes: Uint8Array): Promise<string[]> => {
    const book = await readXlsx(bytes);
    const tabs = findTabs(book);
    const root = sheetRoot(book, must(tabs.main));
    const out: string[] = [];
    for (const link of findAll(root, "hyperlink"))
      out.push(`link:${attr(link, "ref") ?? ""}`);
    const merges = find(root, "mergeCells");
    if (merges !== null)
      for (const merge of childrenNamed(merges, "mergeCell"))
        out.push(`merge:${attr(merge, "ref") ?? ""}`);
    const nodes = parsePart(book, "xl/comments1.xml");
    const commentsRoot = nodes === null ? null : rootOf(nodes);
    if (commentsRoot !== null)
      for (const comment of findAll(commentsRoot, "comment"))
        out.push(`comment:${attr(comment, "ref") ?? ""}`);
    return out;
  };

  it("an inserted row shifts the anchors down with it", async () => {
    const file = await anchored();
    const backend = new ExcelBackend(file, { today: () => "2026-03-15" });
    const ref = await backend.insertRow({
      company: "Umbrella",
      title: "Researcher",
      status: "Offer",
    });
    expect(ref.rowNumber).toBe(2);
    // The anchors sat on Globex's row 2; the new row pushed it to row 3.
    expect(await anchorsOf(file.bytes)).toEqual([
      "link:A3",
      "merge:B3:C3",
      "comment:A3",
    ]);
  });

  it("a reorder carries the anchors to their new rows", async () => {
    const file = await anchored();
    const backend = new ExcelBackend(file, { today: () => "2026-03-15" });
    const res = await backend.setStatus(
      { key: rowKey("Acme", "Engineer"), rowNumber: 3 },
      "Offer",
      ["Applied"],
    );
    // Acme overtakes Globex; the anchors sit on Globex, now on row 3.
    expect(res.ref.rowNumber).toBe(2);
    expect(await anchorsOf(file.bytes)).toEqual([
      "link:A3",
      "merge:B3:C3",
      "comment:A3",
    ]);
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

  it("a refused formatting write is reported and retried on the next load", async () => {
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
    // PRD §7.2: the refusal travels with the read so the page shows the file's state.
    expect(first.writeError).toMatchObject({
      code: "NoFileAccess",
      message: `Can't use "${file.name}": access to it was withdrawn.`,
    });
    file.failWrite = null;
    const before = file.writes;
    const second = await backend.load();
    expect(second.writeRefused).toBeUndefined();
    expect(second.writeError).toBeUndefined();
    expect(file.writes).toBe(before + 1); // the retry formats the file
  });
});

describe("written rows carry their date styles (PRD §5)", () => {
  it("insertRow stores date cells as serials with a date format", async () => {
    const file = new FakeFile(
      await buildWorkbook({
        main: [
          ["Company", "Title", "Status", "Added on", "Updated on"],
          ["Globex", "Designer", "Offer", "2026-03-01", "2026-03-02"],
        ],
      }),
    );
    const backend = new ExcelBackend(file, { today: () => "2026-03-15" });
    await backend.insertRow({
      company: "Umbrella",
      title: "Researcher",
      status: "Applied",
    });
    const state = await readWorkbook(file.bytes);
    const sheet = must(state.tabs.main);
    // The new row sorted below Globex (Offer rank 0 before Applied rank 2).
    for (const col of [3, 4]) {
      const cell = must(cellEl(state.book, sheet, 3, col));
      const v = childrenNamed(cell, "v")[0];
      expect(v).toBeDefined();
      expect(isLocalDate(textOf(must(v)))).toBe(false); // stored as a serial
      expect(
        xfIsDate(state.book, xfAt(state.book, Number(attr(cell, "s") ?? "0"))),
      ).toBe(true); // and carries a date format
    }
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
