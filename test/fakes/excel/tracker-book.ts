/** A tracker as a workbook, the way another program would have written it. */
import { categoriesNamesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { ruleSpecs } from "@/tracker/colors";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { DETAILS_TITLE } from "@/tracker/details";
import { localDateToSerial } from "@/tracker/dates";
import { ruleFormula } from "@/tracker/formulas";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS } from "@/tracker/settings";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import type { Cell, TrackerTables } from "@/tracker/parse";
import type { LabelDef, StatusMode } from "@/tracker/types";
import {
  esc,
  FIRST_OWN_FILL,
  FIRST_OWN_STYLE,
  makeBook,
  solidFill,
  type BookSpec,
  type BookValue,
  type SheetSpec,
} from "./make-book";

/** Company, title, status, updated on. */
export type Job = [string, string, string, string];

/** In the order the tracker sorts them. */
export const JOBS: Job[] = [
  ["Globex", "Designer", "Saved", "2026-03-02"],
  ["Acme", "Engineer", "Applied", "2026-03-04"],
  ["Hooli", "Manager", "Applied", "2026-03-01"],
  ["Initech", "Analyst", "Tech interview", "2026-03-05"],
];

export interface TrackerOptions {
  jobs?: Job[];
  mode?: StatusMode;
  /** One more column with a cell per job. */
  extra?: { name: string; cell: (row: number) => BookValue }[];
  labels?: readonly LabelDef[];
  main?: Partial<SheetSpec>;
  statuses?: Partial<SheetSpec>;
  /** More tabs behind the four. */
  tabs?: SheetSpec[];
  /** Tabs to leave out. */
  without?: ("Statuses" | "Categories" | "Settings")[];
  book?: Partial<BookSpec>;
}

const date = (d: string): BookValue =>
  d === "" ? null : { v: localDateToSerial(d), s: 1 };

export function trackerSpec(o: TrackerOptions = {}): BookSpec {
  const extra = o.extra ?? [];
  const rows: BookValue[][] = [
    [...STANDARD_COLUMNS, ...extra.map((e) => e.name)],
    ...(o.jobs ?? JOBS).map(([company, title, status, updated], i) => [
      company,
      title,
      null,
      status,
      date(updated),
      date(updated),
      null,
      null,
      ...extra.map((e) => e.cell(i + 2)),
    ]),
  ];
  const fills = SEED_CATEGORIES.filter((c) => c.color !== null);
  const without = new Set<string>(o.without ?? []);
  const sides: SheetSpec[] = [
    {
      name: "Statuses",
      rows: statusesTable(o.labels ?? SEED_LABELS),
      ...o.statuses,
    },
    {
      name: "Categories",
      rows: categoriesNamesTable().map((r, i) => {
        const at = fills.findIndex((c) => c.name === r[0]);
        return i === 0 || at < 0
          ? r
          : [r[0] as string, { s: FIRST_OWN_STYLE + at }, r[2] as string];
      }),
    },
    {
      name: "Settings",
      rows: settingsTable({
        statusMode: o.mode ?? "history",
        ...SEED_SETTINGS,
      }),
    },
  ];
  return {
    ...o.book,
    sheets: [
      { name: "Tracker", rows, ...o.main },
      ...sides.filter((s) => !without.has(s.name)),
      ...(o.tabs ?? []),
    ],
    fills: [
      ...fills.map((c) => solidFill((c.color as string).slice(1))),
      ...(o.book?.fills ?? []),
    ],
    xfs: [
      ...fills.map(
        (_, i) =>
          `<xf numFmtId="0" fontId="0" fillId="${FIRST_OWN_FILL + i}" borderId="0" xfId="0" applyFill="1"/>`,
      ),
      ...(o.book?.xfs ?? []),
    ],
  };
}

/** Tables as another program would have stored them: dates as serials, category colours as fills. */
export function bookOfTables(
  tables: TrackerTables,
  o: { rules?: string[]; formulas?: string[] } = {},
): Uint8Array {
  const dates = (tables.main[0] ?? []).flatMap((h, i) =>
    /^(added|updated) on$/i.test(String(h)) ? [i] : [],
  );
  const hexes = (tables.categories ?? [])
    .slice(1)
    .map((r) => String(r[1] ?? ""));
  const colors = [...new Set(hexes.filter((h) => h !== ""))];
  const cell = (c: Cell): BookValue => c ?? null;
  const main = tables.main.map((row, r) =>
    row.map((c, i): BookValue => {
      const text = String(c ?? "");
      if (o.formulas?.includes(`${r}:${i}`))
        return { f: `T("x")`, v: c as string };
      return r > 0 && dates.includes(i) && /^\d{4}-/.test(text)
        ? date(text)
        : cell(c);
    }),
  );
  const titles = {
    statuses: "Statuses",
    categories: "Categories",
    settings: "Settings",
    details: DETAILS_TITLE,
  } as const;
  const sides = (Object.keys(titles) as (keyof typeof titles)[]).flatMap(
    (tab): SheetSpec[] => {
      const table = tables[tab];
      if (table === undefined) return [];
      return [
        {
          name: titles[tab],
          rows: table.map((row, r) =>
            row.map((c, i): BookValue => {
              const hex = String(c ?? "");
              return tab === "categories" && i === 1 && r > 0 && hex !== ""
                ? { s: FIRST_OWN_STYLE + colors.indexOf(hex) }
                : cell(c);
            }),
          ),
        },
      ];
    },
  );
  return makeBook({
    sheets: [
      {
        name: "Tracker",
        rows: main,
        after: (o.rules ?? [])
          .map(
            (f, i) =>
              `<conditionalFormatting sqref="A2:A99"><cfRule type="expression" priority="${i + 1}"><formula>${esc(f)}</formula></cfRule></conditionalFormatting>`,
          )
          .join(""),
      },
      ...sides,
    ],
    fills: colors.map((c) => solidFill(c.slice(1))),
    xfs: colors.map(
      (_, i) =>
        `<xf numFmtId="0" fontId="0" fillId="${FIRST_OWN_FILL + i}" borderId="0" xfId="0" applyFill="1"/>`,
    ),
  });
}

export const trackerBook = (o: TrackerOptions = {}): Uint8Array =>
  makeBook(trackerSpec(o));

/** What Google Sheets gives for File > Download: its own rule formulas and lists down to the last row. */
export function googleDownload(o: TrackerOptions = {}): Uint8Array {
  const specs = ruleSpecs(o.labels ?? SEED_LABELS, SEED_CATEGORIES);
  const rules = specs
    .map(
      (s, i) =>
        `<conditionalFormatting sqref="A1:H1000"><cfRule type="expression" dxfId="${i}" priority="${i + 1}"><formula>${esc(ruleFormula(s, "D"))}</formula></cfRule></conditionalFormatting>`,
    )
    .join("");
  const list = (sqref: string, tab: string): string =>
    `<dataValidations><dataValidation type="list" allowBlank="1" sqref="${sqref}"><formula1>${tab}!$A$2:$A$1000</formula1></dataValidation></dataValidations>`;
  return trackerBook({
    ...o,
    main: {
      after: rules + (o.mode === "single" ? list("D2:D1000", "Statuses") : ""),
    },
    statuses: { after: list("B2:B1000", "Categories") },
    book: {
      dxfs: specs.map(
        (s) =>
          `<dxf><font/><fill><patternFill patternType="solid"><fgColor rgb="FF${s.color.slice(1)}"/><bgColor rgb="FF${s.color.slice(1)}"/></patternFill></fill><border/></dxf>`,
      ),
      ...o.book,
    },
  });
}
