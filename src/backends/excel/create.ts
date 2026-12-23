/** A new tracker file (Excel PRD §9): the four tabs, seed, header style, filter, dropdowns and colour rules. */
import { STANDARD_COLUMNS } from "@/tracker/columns";
import type { TrackerTables } from "@/tracker/parse";
import { SEED_SETTINGS } from "@/tracker/settings";
import { settingsTable } from "@/tracker/tabs";
import type { StatusMode } from "@/tracker/types";
import { Package } from "./package";
import { styleHeader, tidy, writeTable } from "./tidy";
import { emptyStylesRoot } from "./styles";
import {
  MAIN_TITLE,
  SETTINGS_TITLE,
  STYLES_TYPE,
  Workbook,
  WORKBOOK_TYPE,
} from "./workbook";
import { child, element, textElement, type XElement } from "./xml";

export const MAIN_WIDTHS = [22, 28, 30, 30, 13, 13, 14, 40];
/** Excel filters only the rows of this range and grows it with inserted rows. */
const FILTER_ROWS = 1000;

/** A workbook with no tabs yet. */
export async function blankWorkbook(): Promise<Workbook> {
  const pkg = Package.empty();
  const workbook = "xl/workbook.xml";
  pkg.newPart(
    workbook,
    element(
      "workbook",
      {
        xmlns: "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
        "xmlns:r":
          "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
      },
      [
        element("workbookPr"),
        element("bookViews", {}, [element("workbookView")]),
        element("sheets"),
      ],
    ),
    WORKBOOK_TYPE,
  );
  await pkg.addRel("", "officeDocument", workbook);
  pkg.newPart("xl/styles.xml", emptyStylesRoot(), STYLES_TYPE);
  await pkg.addRel(workbook, "styles", "xl/styles.xml");
  return Workbook.load(pkg);
}

/** The bytes of a new, empty tracker. */
export async function newTrackerFile(
  statusMode: StatusMode,
): Promise<Uint8Array> {
  const book = await blankWorkbook();
  const main = book.sheet(await book.addSheet(MAIN_TITLE));
  const header: TrackerTables["main"] = [[...STANDARD_COLUMNS]];
  writeTable(main, header, []);
  styleHeader(book, main, STANDARD_COLUMNS.length, MAIN_WIDTHS);
  main.insert(element("autoFilter", { ref: `A1:H${FILTER_ROWS}` }));
  const settings = book.sheet(await book.addSheet(SETTINGS_TITLE));
  const rows = settingsTable({ statusMode, ...SEED_SETTINGS });
  // Statuses and Categories are seeded by the tidy below, in PRD tab order.
  writeTable(settings, rows, []);
  styleHeader(book, settings, 2, [30, 30]);
  await tidy(book);
  orderTabs(book);
  const names = element("definedNames", {}, [
    textElement("definedName", `${MAIN_TITLE}!$A$1:$H$${FILTER_ROWS}`, {
      name: "_xlnm._FilterDatabase",
      localSheetId: 0,
      hidden: 1,
    }),
  ]);
  const sheets = child(book.root, "sheets") as XElement;
  book.root.children.splice(book.root.children.indexOf(sheets) + 1, 0, names);
  return book.save();
}

/** Tracker, Statuses, Categories, Settings, as a new Google Sheet has them. */
function orderTabs(book: Workbook): void {
  const list = child(book.root, "sheets") as XElement;
  const at = list.children.findIndex(
    (c) =>
      typeof c !== "string" &&
      c.attrs.some(([k, v]) => k === "name" && v === SETTINGS_TITLE),
  );
  list.children.push(...list.children.splice(at, 1));
}
