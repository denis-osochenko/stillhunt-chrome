// Tracker files for tests, written without the code under test.
import {
  ExcelBackend,
  type ExcelBackendOptions,
} from "@/backends/excel/backend";
import { TrackerFile } from "@/backends/excel/file";
import { Workbook } from "@/backends/xlsx/workbook";
import { normalizeHex } from "@/tracker/categories";
import type { Cell, TrackerTables } from "@/tracker/parse";
import { FakeFileHandle } from "@@/test/fakes/excel/file-handle";
import { memoryHandles } from "./file-handle";
import { rawBook, type RawBook, type RawCell, type RawSheet } from "./workbook";

const escape = (s: string): string =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** One colour rule over the whole tab for each formula. */
export const ruleXml = (formulas: readonly string[]): string =>
  formulas
    .map(
      (f, i) =>
        `<conditionalFormatting sqref="A2:Z50"><cfRule type="expression" priority="${i + 1}"><formula>${escape(f.replace(/^=/, ""))}</formula></cfRule></conditionalFormatting>`,
    )
    .join("");

export interface TrackerSpec extends Partial<Omit<RawBook, "sheets">> {
  tables: TrackerTables;
  /** "row:column" (0-based, header row 0) of cells that are formulas. */
  formulas?: readonly string[];
  main?: Partial<RawSheet>;
  /** Tabs after ours. */
  more?: RawSheet[];
}

/** An `.xlsx` with the tracker's tabs; the colour text of Categories becomes fills. */
export function trackerBytes(spec: TrackerSpec): Uint8Array {
  const { tables, formulas = [], main, more = [], ...book } = spec;
  const fills: string[] = [];
  const cell = (v: Cell): RawCell => v;
  const categories = tables.categories?.map((row, i) =>
    row.map((v, c): RawCell => {
      const hex = i > 0 && c === 1 ? normalizeHex(String(v ?? "")) : null;
      if (hex === null) return cell(v);
      fills.push(hex.slice(1));
      return { v: null, s: fills.length };
    }),
  );
  const rows = tables.main.map((row, r) =>
    row.map((v, c): RawCell =>
      formulas.includes(`${r}:${c}`) ? { v, f: "A1&B1" } : cell(v),
    ),
  );
  const side = (name: string, table?: RawCell[][]): RawSheet[] =>
    table ? [{ name, rows: table }] : [];
  return rawBook({
    styles: `<fills count="${fills.length + 2}"><fill/><fill/>${fills.map((f) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${f}"/></patternFill></fill>`).join("")}</fills><cellXfs count="${fills.length + 1}"><xf/>${fills.map((_, i) => `<xf fillId="${i + 2}"/>`).join("")}</cellXfs>`,
    ...book,
    sheets: [
      { name: "Tracker", rows, ...main },
      ...side("Statuses", tables.statuses),
      ...side("Categories", categories),
      ...side("Settings", tables.settings),
      ...more,
    ],
  });
}

/** The tabs of a file as tables; colours as the hex of their fills. */
export async function readTables(bytes: Uint8Array): Promise<TrackerTables> {
  const book = await Workbook.open(bytes);
  const of = (name: string): Cell[][] | undefined => {
    const tab = book.tabs().find((t) => t.name === name);
    return tab && book.sheet(tab).table();
  };
  const out: TrackerTables = { main: of("Tracker") ?? [] };
  const [statuses, settings] = [of("Statuses"), of("Settings")];
  if (statuses) out.statuses = statuses;
  if (settings) out.settings = settings;
  const tab = book.tabs().find((t) => t.name === "Categories");
  if (tab) {
    const sheet = book.sheet(tab);
    out.categories = sheet
      .table()
      .map((row, i) =>
        i === 0
          ? row
          : [
              row[0] ?? "",
              book.styles.fill(sheet.style(i + 1, 2)) ?? "",
              row[2] ?? "",
            ],
      );
  }
  return out;
}

/** A backend over an in-memory file. */
export function backendFor(bytes: Uint8Array, opts?: ExcelBackendOptions) {
  const handle = new FakeFileHandle("Jobs.xlsx", bytes);
  const file = new TrackerFile(
    memoryHandles({ f1: handle }),
    "f1",
    "Jobs.xlsx",
  );
  return { handle, file, backend: new ExcelBackend(file, opts) };
}
