// A new tracker file (Excel HLD §8).
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { SEED_SETTINGS } from "@/tracker/settings";
import { MAIN_TITLE, settingsTable } from "@/tracker/tabs";
import type { StandardColumn, StatusMode } from "@/tracker/types";
import { areaName } from "../xlsx/a1";
import { setFilter } from "../xlsx/filter";
import type { Styles } from "../xlsx/styles";
import { Workbook } from "../xlsx/workbook";
import { readTracker } from "./document";
import { seedSideTabs, writeSide } from "./edits";
import { addCategoryDropdown, format } from "./formatting";

const WIDTHS: Record<StandardColumn, number> = {
  Company: 22,
  Title: 32,
  Link: 32,
  Status: 24,
  "Added on": 12,
  "Updated on": 12,
  Salary: 16,
  Notes: 40,
};

/** Dates show as dates and long texts keep their lines, also in rows a person adds. */
function columnStyle(styles: Styles, column: StandardColumn): number {
  if (column === "Added on" || column === "Updated on") return styles.asDate(0);
  if (column === "Status" || column === "Notes") return styles.asWrapped(0);
  return 0;
}

export function newTracker(statusMode: StatusMode): Promise<Uint8Array> {
  const book = Workbook.create();
  const main = book.addSheet(MAIN_TITLE);
  main.setColumns(
    STANDARD_COLUMNS.map((c) => ({
      width: WIDTHS[c],
      style: columnStyle(book.styles, c),
    })),
  );
  STANDARD_COLUMNS.forEach((name, i) =>
    main.set(1, i + 1, name, book.styles.header()),
  );
  setFilter(
    book,
    main,
    areaName({ r1: 1, c1: 1, r2: 2, c2: STANDARD_COLUMNS.length }),
  );
  seedSideTabs(readTracker(book, false));
  const seeded = readTracker(book, false);
  addCategoryDropdown(seeded);
  writeSide(
    seeded,
    "settings",
    settingsTable({ statusMode, ...SEED_SETTINGS }),
  );
  format(readTracker(book, false));
  return book.save();
}
