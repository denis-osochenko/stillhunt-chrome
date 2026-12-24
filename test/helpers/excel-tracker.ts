/** An Excel tracker on a fake disk, with everything a user may add to it. */
import type { Cell } from "@/tracker/parse";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS } from "@/tracker/settings";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import { categoriesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { ExcelBackend } from "@/backends/excel/backend";
import { LocalFile } from "@/backends/excel/local-file";
import { FakeDisk } from "../fakes/excel/file-handle";
import { buildXlsx, fillXml, type BookSpec, type SheetSpec } from "./xlsx";

export const TODAY = "2026-12-24";
export const HEADER = [
  "Company",
  "Title",
  "Status",
  "Added on",
  "Updated on",
  "Notes",
];

/** Three jobs in sorted order: Saved, Applied, Closed. */
export const JOBS: Cell[][] = [
  HEADER,
  ["Globex", "Designer", "Saved", 46350, 46350, "g"],
  ["Acme", "Engineer", "Applied", 46340, 46345, "a"],
  ["Initech", "Analyst", "Rejected", 46330, 46340, "i"],
];

const COLORS = SEED_CATEGORIES.map((c) => c.color);
const FILLS = COLORS.filter((c): c is string => c !== null);

/** The side tabs as a tracker downloaded from Google Sheets has them; the category colours are fills (style 2 on). */
export function sideTabs(
  opts: { mode?: "single" | "history" } = {},
): SheetSpec[] {
  const styles: Record<string, number> = {};
  COLORS.forEach((c, i) => {
    if (c !== null) styles[`B${i + 2}`] = FILLS.indexOf(c) + 2;
  });
  return [
    { name: "Statuses", rows: statusesTable(SEED_LABELS) },
    {
      name: "Categories",
      rows: categoriesTable(SEED_CATEGORIES).map((r, i) =>
        i === 0 ? r : [r[0] ?? "", "", r[2] ?? ""],
      ),
      styles,
    },
    {
      name: "Settings",
      rows: settingsTable({
        statusMode: opts.mode ?? "single",
        ...SEED_SETTINGS,
      }),
    },
  ];
}

/** Style 1 is a date; 2 and up are the category fills. */
export const STYLES: Pick<BookSpec, "fills" | "xfs"> = {
  fills: FILLS.map(fillXml).join(""),
  xfs:
    '<xf numFmtId="14" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>' +
    FILLS.map(
      (_, i) =>
        `<xf numFmtId="0" fontId="0" fillId="${i + 2}" borderId="0" applyFill="1"/>`,
    ).join(""),
};

export interface ExcelSetup {
  disk: FakeDisk;
  backend: ExcelBackend;
}

export const backendFor = (disk: FakeDisk): ExcelBackend =>
  new ExcelBackend(async () => new LocalFile(disk.handle), {
    today: () => TODAY,
  });

/** A tracker whose main tab is `main` over JOBS, with side tabs, more tabs and parts. */
export async function trackerDisk(
  main: Partial<SheetSpec> = {},
  book: Partial<BookSpec> = {},
  opts: { mode?: "single" | "history"; tabs?: SheetSpec[] } = {},
): Promise<FakeDisk> {
  return new FakeDisk(
    await buildXlsx({
      ...STYLES,
      ...book,
      sheets: [
        { name: "Tracker", rows: JOBS, ...main },
        ...sideTabs(opts),
        ...(opts.tabs ?? []),
      ],
    }),
  );
}

export async function setup(
  ...args: Parameters<typeof trackerDisk>
): Promise<ExcelSetup> {
  const disk = await trackerDisk(...args);
  return { disk, backend: backendFor(disk) };
}

export const refTo = (
  company: string,
  title: string,
): { key: string; rowNumber: number } => ({
  key: `${company.toLowerCase()}\0${title.toLowerCase()}`,
  rowNumber: 2,
});
