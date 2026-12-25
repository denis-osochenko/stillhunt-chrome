// Tracker files as the node side sees them: built and read with the repo's own xlsx code.
import { Workbook } from "../../src/backends/xlsx/workbook";
import { rawBook, type RawCell } from "../../test/helpers/workbook";

export const HEADER = [
  "Company",
  "Title",
  "Link",
  "Status",
  "Added on",
  "Updated on",
  "Salary",
  "Notes",
] as const;

/** An Excel date serial (1900 system). */
export const serial = (iso: string): number =>
  (Date.parse(iso) - Date.UTC(1899, 11, 30)) / 86_400_000;

/** Today's date serial in local time, as the product writes it. */
export function todaySerial(): number {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return serial(
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
  );
}

/**
 * A tracker file in status history mode. Stillhunt adds the tabs it lacks when it first reads it, with the
 * seed labels; `labels` replaces those with the file's own.
 */
export function trackerBytes(
  jobs: { company: string; title: string; status: string; notes?: string }[],
  extra: { labels?: [label: string, category: string][] } = {},
): Uint8Array {
  const day = serial("2026-12-01");
  const labels = extra.labels && {
    name: "Statuses",
    rows: [["Label", "Category"], ...extra.labels],
  };
  return rawBook({
    sheets: [
      {
        name: "Tracker",
        rows: [
          [...HEADER],
          ...jobs.map((j): RawCell[] => [
            j.company,
            j.title,
            null,
            j.status,
            day,
            day,
            null,
            j.notes ?? null,
          ]),
        ],
      },
      ...(labels ? [labels] : []),
      {
        name: "Settings",
        rows: [
          ["Key", "Value"],
          ["Status mode", "History"],
        ],
      },
      {
        name: "My stats",
        rows: [["Sent this week", 3]],
      },
    ],
  });
}

/** A file that is not a tracker yet: no Company or Title column. */
export const otherBytes = (): Uint8Array =>
  rawBook({
    sheets: [
      {
        name: "Ideas",
        rows: [
          ["Name", "Why"],
          ["Acme", "close to home"],
        ],
      },
    ],
  });

/** What Excel writes for a password-protected file: an OLE container holding the encrypted package. */
export const passwordProtectedBytes = (): Uint8Array =>
  Buffer.concat([
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
    Buffer.alloc(504),
    Buffer.from("EncryptedPackage", "utf16le"),
    Buffer.alloc(64),
  ]);

/** The cells of a tab, row by row. */
export async function cells(
  bytes: Uint8Array,
  name: string,
): Promise<unknown[][]> {
  const book = await Workbook.open(bytes);
  const tab = book.tabs().find((t) => t.name === name);
  if (!tab) throw new Error(`no tab ${name}`);
  return book.sheet(tab).table();
}

export async function tabNames(bytes: Uint8Array): Promise<string[]> {
  return (await Workbook.open(bytes)).tabs().map((t) => t.name);
}

/** The rows of the first tab by column name, in the file's order. */
export async function jobs(
  bytes: Uint8Array,
): Promise<Record<string, unknown>[]> {
  const book = await Workbook.open(bytes);
  const [tab] = book.tabs();
  if (!tab) throw new Error("the file has no tab");
  const [header = [], ...rows] = book.sheet(tab).table();
  return rows
    .filter((r) => r.length > 0)
    .map((r) =>
      Object.fromEntries(header.map((h, i) => [String(h), r[i] ?? null])),
    );
}

/** The job of one company. */
export async function job(
  bytes: Uint8Array,
  company: string,
): Promise<Record<string, unknown> | undefined> {
  return (await jobs(bytes)).find((j) => j["Company"] === company);
}

/** The file with one cell changed, as another program would save it. */
export async function withCell(
  bytes: Uint8Array,
  company: string,
  column: string,
  value: string,
): Promise<Uint8Array> {
  const book = await Workbook.open(bytes);
  const [tab] = book.tabs();
  if (!tab) throw new Error("the file has no tab");
  const sheet = book.sheet(tab);
  const table = sheet.table();
  const col = table[0]?.indexOf(column) ?? -1;
  const companyCol = table[0]?.indexOf("Company") ?? -1;
  const row = table.findIndex((r) => r[companyCol] === company);
  if (col < 0 || row < 0) throw new Error(`no ${column} for ${company}`);
  sheet.set(row + 1, col + 1, value);
  return book.save();
}
