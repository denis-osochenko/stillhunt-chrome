// The Excel backend over an in-memory file built from a contract seed.
import { FakeFileHandle } from "@@/test/fakes/excel/file-handle";
import type { ContractSeed } from "@@/test/contracts/backend/harness";
import {
  ExcelBackend,
  type ExcelBackendOptions,
} from "@/backends/excel-file/backend";
import { readDocument } from "@/backends/excel-file/document";
import { FileStore } from "@/backends/excel-file/file-store";
import { openWorkbook } from "@/backends/ooxml/workbook";
import { normalizeHex } from "@/tracker/categories";
import { isOurFormula } from "@/tracker/formulas";
import type { Cell, TrackerTables } from "@/tracker/parse";
import { miniXlsx, sheetXml, type TestCell } from "./workbook";

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

/** A workbook holding the seed; colours are fills, as in a real tracker. */
export function seedXlsx(seed: ContractSeed): Uint8Array {
  const { tables } = seed;
  const formulas = new Set(seed.formulas);
  const colors: string[] = [];
  const cell = (value: Cell): TestCell => (value === "" ? null : value);
  const plain = (t: Cell[][]) => t.map((r) => r.map(cell));
  const main = tables.main.map((r, i) =>
    r.map((c, j) =>
      formulas.has(`${i}:${j}`)
        ? {
            f: "$A$1&$B$1",
            v: String(c ?? ""),
            t: "str",
          }
        : cell(c),
    ),
  );
  const categories = tables.categories?.map((r, i) =>
    r.map((c, j): TestCell => {
      const hex = i > 0 && j === 1 ? normalizeHex(String(c ?? "")) : null;
      if (hex === null) return cell(c);
      colors.push(hex);
      return { s: colors.length };
    }),
  );
  const sheets: Record<string, string> = {};
  const rules = [...(seed.ourRules ?? []), ...(seed.userRules ?? [])];
  const after = rules
    .map(
      (f, i) =>
        `<conditionalFormatting sqref="A1:G1048576"><cfRule type="expression" priority="${i + 1}"><formula>${f.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</formula></cfRule></conditionalFormatting>`,
    )
    .join("");
  sheets.Tracker = sheetXml(main, after);
  if (tables.statuses) sheets.Statuses = sheetXml(plain(tables.statuses));
  if (categories) sheets.Categories = sheetXml(categories);
  if (tables.settings) sheets.Settings = sheetXml(plain(tables.settings));
  const fills = colors
    .map(
      (c) =>
        `<fill><patternFill patternType="solid"><fgColor rgb="FF${c.slice(1)}"/></patternFill></fill>`,
    )
    .join("");
  const xfs = colors
    .map((_, i) => `<xf numFmtId="0" fillId="${i + 1}" applyFill="1"/>`)
    .join("");
  const styles = `<styleSheet xmlns="${NS}"><fills count="${colors.length + 1}"><fill><patternFill patternType="none"/></fill>${fills}</fills><cellXfs count="${colors.length + 1}"><xf numFmtId="0"/>${xfs}</cellXfs></styleSheet>`;
  return miniXlsx({ sheets, styles });
}

export function excelTracker(
  seed: ContractSeed,
  options: ExcelBackendOptions = {},
  bytes: Uint8Array = seedXlsx(seed),
) {
  const file = new FakeFileHandle("Job tracker.xlsx", bytes);
  const store = new FileStore(async () => file.asHandle(), file.name);
  const backend = new ExcelBackend(store, {
    today: () => seed.today,
    tidyOnLoad: false,
    ...options,
  });
  return { file, store, backend };
}

export async function fileTables(bytes: Uint8Array): Promise<TrackerTables> {
  return readDocument(await openWorkbook(bytes)).doc.tables;
}

/** Ours and the user's colour rules; the user's as the seed wrote them. */
export async function fileRules(
  bytes: Uint8Array,
): Promise<{ ours: number; user: string[] }> {
  const wb = await openWorkbook(bytes);
  const main = wb.sheet(wb.tabs[0]?.name ?? "");
  const formulas = [
    ...main.toXml().matchAll(/<formula>([^<]*)<\/formula>/g),
  ].map((m) =>
    (m[1] as string)
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&"),
  );
  return {
    ours: formulas.filter(isOurFormula).length,
    user: formulas.filter((f) => !isOurFormula(f)),
  };
}
