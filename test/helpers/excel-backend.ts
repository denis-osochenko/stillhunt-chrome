/** An Excel backend over an in-memory file, and tracker files built from plain tables. */
import type { TrackerTables } from "@/tracker/parse";
import { normalizeHex } from "@/tracker/categories";
import { isOurFormula } from "@/tracker/formulas";
import {
  ExcelBackend,
  type ExcelBackendOptions,
} from "@/backends/excel/backend";
import { FileStore } from "@/backends/excel/file-store";
import { TrackerFile } from "@/backends/excel/tracker-file";
import type { FakeFile } from "./file-handle";
import { letter, makeXlsx, openPackage, type TabSpec } from "./xlsx";

export const excelBackend = (
  file: FakeFile,
  opts?: ExcelBackendOptions,
): ExcelBackend =>
  new ExcelBackend(async () => new FileStore(file, {}, async () => {}), opts);

const rule = (formula: string, priority: number): string =>
  `<conditionalFormatting sqref="A2:C50"><cfRule type="expression" dxfId="0" priority="${priority}"><formula>${formula
    .replace(/^=/, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")}</formula></cfRule></conditionalFormatting>`;

/** A file with the tables; colours are painted from the text in Categories column B, as they are stored. */
export async function trackerXlsx(
  tables: TrackerTables,
  opts: {
    userRules?: string[];
    ourRules?: string[];
    formulas?: string[];
    extra?: TabSpec[];
  } = {},
): Promise<Uint8Array<ArrayBuffer>> {
  const main = tables.main.map((r) => [...r]);
  for (const key of opts.formulas ?? []) {
    const [r = 0, c = 0] = key.split(":").map(Number);
    const row = main[r] ?? [];
    while (row.length <= c) row.push("");
    row[c] = `=A1&B1|${String(row[c] ?? "")}`;
  }
  const rules = [...(opts.ourRules ?? []), ...(opts.userRules ?? [])];
  const tabs: TabSpec[] = [
    {
      name: "Tracker",
      rows: main,
      after: rules.map((f, i) => rule(f, i + 1)).join(""),
    },
  ];
  if (tables.statuses) tabs.push({ name: "Statuses", rows: tables.statuses });
  const fills: string[] = [];
  const xfs: string[] = [];
  if (tables.categories) {
    const styles: Record<string, number> = {};
    tables.categories.forEach((row, i) => {
      const hex = i > 0 ? normalizeHex(String(row[1] ?? "")) : null;
      if (hex === null) return;
      fills.push(
        `<fill><patternFill patternType="solid"><fgColor rgb="FF${hex.slice(1)}"/></patternFill></fill>`,
      );
      xfs.push(
        `<xf numFmtId="0" fontId="0" fillId="${fills.length + 1}" borderId="0"/>`,
      );
      styles[`${letter(1)}${i + 1}`] = xfs.length;
    });
    tabs.push({
      name: "Categories",
      rows: tables.categories.map((r, i) =>
        i === 0 ? r : [r[0] ?? "", "", r[2] ?? ""],
      ),
      styles,
    });
  }
  if (tables.settings) tabs.push({ name: "Settings", rows: tables.settings });
  return makeXlsx({
    tabs: [...tabs, ...(opts.extra ?? [])],
    fills,
    xfs,
    dxfs: ["<dxf><font><b/></font></dxf>"],
  });
}

/** What the file holds, read afresh; a tab that is not there stays undefined. */
export async function readTables(bytes: Uint8Array): Promise<TrackerTables> {
  const file = await TrackerFile.open(bytes);
  const { main, statuses, settings, categories } = file.document().tables;
  return {
    main,
    ...(file.side("statuses") ? { statuses } : {}),
    ...(file.side("settings") ? { settings } : {}),
    ...(file.side("categories") ? { categories } : {}),
  };
}

export async function readRules(
  bytes: Uint8Array,
): Promise<{ ours: number; user: string[] }> {
  const pkg = await openPackage(bytes);
  const formulas = [
    ...pkg.xml("xl/worksheets/sheet1.xml").descendants("cfRule"),
  ].map((r) => r.first("formula")?.text() ?? "");
  return {
    ours: formulas.filter(isOurFormula).length,
    user: formulas.filter((f) => !isOurFormula(f)),
  };
}
