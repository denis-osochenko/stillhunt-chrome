/**
 * The new-tracker workbook (HLD §6.1, PRD §9): Tracker, Statuses, Categories
 * and Settings tabs with the seed content, the header style, the filter, the
 * dropdowns and the category colour rules — the same file the Google Sheets
 * backend creates, as an `.xlsx`. Everything goes through the same read and
 * format code as an opened file, so a created file is a clean file: the first
 * load finds nothing out of place and writes nothing.
 */
import {
  CATEGORIES_TITLE,
  SEED_CATEGORIES,
  categoriesNamesTable,
} from "@/tracker/categories";
import { formattingVersion, ruleSpecs } from "@/tracker/colors";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { columnLetter } from "@/tracker/formulas";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS } from "@/tracker/settings";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import type { StatusMode } from "@/tracker/types";
import {
  rewriteColorRules,
  setAutoFilter,
  setListDropdown,
  styleHeaderRow,
} from "./sheetfmt";
import { solidFillXfIndex } from "./styles";
import {
  cellEl,
  markDirty,
  readXlsx,
  writeXlsx,
  xmlDecl,
  XlsxError,
  type Xlsx,
} from "./xlsx";
import { writeZip, type ZipEntry } from "./zip";
import { escapeAttr, escapeText, setAttr } from "./xml";
import {
  findTabs,
  MAIN_TITLE,
  SETTINGS_TITLE,
  STATUSES_TITLE,
} from "./workbook";

const enc = new TextEncoder();
const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const PKG_NS = "http://schemas.openxmlformats.org/package/2006/content-types";
const REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const DOC_TYPE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** Column (0-based) of the Category column on the Statuses tab. */
export const STATUS_CATEGORY_COLUMN = 1;

/** One seed cell value: a string; empty cells are left out except styled ones. */
type Sheet = { title: string; table: string[][]; fillCol?: number };

const DECL = xmlDecl().raw;

function sheetXml(sheet: Sheet): string {
  const rows = sheet.table
    .map((row, r) => {
      const cells = row
        .map((value, c) => {
          const ref = `${columnLetter(c)}${r + 1}`;
          if (value === "") return sheet.fillCol === c ? `<c r="${ref}"/>` : "";
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeText(value)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  return `${DECL}<worksheet xmlns="${NS}"><sheetData>${rows}</sheetData></worksheet>`;
}

const part = (name: string, content: string): ZipEntry => ({
  name,
  bytes: enc.encode(content),
});

/** Build the new workbook's bytes; see the module comment for what it holds. */
export async function createWorkbook(opts: {
  statusMode: StatusMode;
}): Promise<Uint8Array> {
  const width = STANDARD_COLUMNS.length;
  const statusCol = STANDARD_COLUMNS.indexOf("Status");
  const version = formattingVersion(
    SEED_LABELS,
    statusCol,
    SEED_CATEGORIES,
    width,
  );
  const sheets: Sheet[] = [
    { title: MAIN_TITLE, table: [[...STANDARD_COLUMNS]] },
    { title: STATUSES_TITLE, table: statusesTable(SEED_LABELS) },
    { title: CATEGORIES_TITLE, table: categoriesNamesTable(), fillCol: 1 },
    {
      title: SETTINGS_TITLE,
      table: settingsTable({
        statusMode: opts.statusMode,
        ...SEED_SETTINGS,
        formattingVersion: version,
      }),
    },
  ];
  const names = (s: Sheet): string => escapeAttr(s.title);
  const contentTypes =
    DECL +
    `<Types xmlns="${PKG_NS}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join(
        "",
      )}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;
  const workbook =
    DECL +
    `<workbook xmlns="${NS}" xmlns:r="${DOC_TYPE}"><bookViews><workbookView/></bookViews><sheets>${sheets
      .map(
        (s, i) =>
          `<sheet name="${names(s)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
      )
      .join("")}</sheets></workbook>`;
  const rels =
    DECL +
    `<Relationships xmlns="${REL_NS}">${sheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="${DOC_TYPE}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join(
        "",
      )}<Relationship Id="rId${sheets.length + 1}" Type="${DOC_TYPE}/styles" Target="styles.xml"/></Relationships>`;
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
    ...sheets.map((s, i) =>
      part(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)),
    ),
  ]);
  const x = await readXlsx(bytes);
  return formatNew(x, opts.statusMode);
}

/**
 * The formatting pass over a freshly built workbook: header styles, the
 * filter, the seed category fills, the colour rules and the dropdowns.
 */
function formatNew(x: Xlsx, statusMode: StatusMode): Promise<Uint8Array> {
  const tabs = findTabs(x);
  const { main, statuses, categories, settings } = tabs;
  if (
    statuses === undefined ||
    categories === undefined ||
    settings === undefined
  )
    throw new XlsxError("The new workbook is missing a tab");
  const width = STANDARD_COLUMNS.length;
  const statusCol = STANDARD_COLUMNS.indexOf("Status");
  styleHeaderRow(x, main, width);
  styleHeaderRow(x, statuses, 2);
  styleHeaderRow(x, categories, 3);
  styleHeaderRow(x, settings, 2);
  // The seed category colours are the fills of the Categories tab's column B.
  SEED_CATEGORIES.forEach((cat, i) => {
    if (cat.color === null) return;
    const cell = cellEl(x, categories, i + 2, STATUS_CATEGORY_COLUMN);
    if (cell === null) return;
    setAttr(cell, "s", String(solidFillXfIndex(x, cat.color)));
    markDirty(x, categories.path);
  });
  setAutoFilter(x, main, width);
  rewriteColorRules(
    x,
    main,
    statusCol,
    width,
    ruleSpecs(SEED_LABELS, SEED_CATEGORIES),
  );
  setListDropdown(x, main, statusCol, statusMode === "single", STATUSES_TITLE);
  setListDropdown(x, statuses, STATUS_CATEGORY_COLUMN, true, CATEGORIES_TITLE);
  return writeXlsx(x);
}
