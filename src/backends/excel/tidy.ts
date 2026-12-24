/** What every read puts right in a tracker file (Excel PRD §5): missing tabs, colours, dropdown lists, row order. */
import { formattingVersion, headerWidth, ruleSpecs } from "@/tracker/colors";
import type { TrackerSchema } from "@/tracker/types";
import { parseSettings } from "@/tracker/tabs";
import { isBlankTable } from "../ops/settings-ops";
import * as ops from "../ops/table-ops";
import { rulesCurrent, writeRules } from "./color-rules";
import {
  addDropdown,
  dropdownDrifted,
  hasDropdown,
  listSource,
  setDropdownSource,
} from "./dropdowns";
import type { TrackerFile } from "./tracker-file";

/** Column B of Statuses: the Category dropdown. */
const CATEGORY_COLUMN = 1;

/** How many rows below the header a side tab uses. */
async function filledRows(
  file: TrackerFile,
  tab: "statuses" | "categories",
): Promise<number> {
  const cells = (await file.side(tab))?.table().cells ?? [];
  let last = cells.length;
  while (last > 1 && String(cells[last - 1]?.[0] ?? "").trim() === "") last--;
  return Math.max(last - 1, 0);
}

export const statusSource = async (file: TrackerFile): Promise<string> =>
  listSource(file.sideName("statuses"), await filledRows(file, "statuses"));

/** Adds what `ensureSchema` says is missing: columns (when `columns`), tabs and their seed. */
export async function addMissing(
  file: TrackerFile,
  opts: { columns: boolean },
): Promise<void> {
  const { tables } = file.doc;
  const blank = {
    statuses: isBlankTable(tables.statuses),
    categories: isBlankTable(tables.categories),
    settings: isBlankTable(tables.settings),
  };
  const next = ops.ensureSchema(file.doc);
  if (opts.columns) file.writeHeader(next.tables.main[0] ?? []);
  if (blank.statuses) await file.writeSide("statuses", next.tables.statuses);
  if (blank.categories) await file.seedCategories();
  if (blank.settings) await file.writeSide("settings", next.tables.settings);
  if (blank.statuses) {
    const statuses = await file.side("statuses");
    if (statuses !== undefined && !hasDropdown(statuses, CATEGORY_COLUMN))
      addDropdown(
        statuses,
        CATEGORY_COLUMN,
        listSource(
          file.sideName("categories"),
          await filledRows(file, "categories"),
        ),
      );
  }
  await file.refresh();
}

/** Brings our colour rules, dropdown lists and the Formatting version in line with the tabs. Needs a Status column. */
export async function updateFormatting(
  file: TrackerFile,
  schema: TrackerSchema,
): Promise<void> {
  const column = schema.columns.Status;
  if (column === undefined) return;
  const width = headerWidth(file.doc.tables.main[0] ?? []);
  const version = formattingVersion(
    schema.labels,
    column,
    schema.categories,
    width,
  );
  const stale =
    parseSettings(file.doc.tables.settings).formattingVersion !== version;
  const specs = ruleSpecs(schema.labels, schema.categories);
  const { main, styles } = file;
  const touch = (): void => file.book.touch(main.part);
  if (!rulesCurrent(main, styles, specs, column, width, file.last)) {
    writeRules(main, styles, specs, column, width);
    touch();
  }
  const statuses = file.sideName("statuses");
  const source = await statusSource(file);
  if (dropdownDrifted(main, column, statuses, source)) {
    setDropdownSource(main, column, source);
    touch();
  } else if (
    // Added with a new format only: a dropdown the user removed stays removed.
    stale &&
    schema.statusMode === "single" &&
    !hasDropdown(main, column)
  ) {
    addDropdown(main, column, source);
    touch();
  }
  const labels = await file.side("statuses");
  const categories = listSource(
    file.sideName("categories"),
    await filledRows(file, "categories"),
  );
  if (
    labels !== undefined &&
    dropdownDrifted(
      labels,
      CATEGORY_COLUMN,
      file.sideName("categories"),
      categories,
    )
  ) {
    setDropdownSource(labels, CATEGORY_COLUMN, categories);
    file.book.touch(labels.part);
  }
  if (stale)
    await file.writeSide(
      "settings",
      ops.ensureFormatting(file.doc).tables.settings,
    );
}

/** Sorts the rows; the file is unchanged when they are in order. */
export async function sortRows(file: TrackerFile): Promise<void> {
  const { order } = ops.sortDocument(file.doc);
  if (order === null) return;
  await file.arrange(order);
  await file.refresh();
}

/** All of it, in one save. */
export async function tidy(file: TrackerFile): Promise<void> {
  const { tables } = file.doc;
  if (
    [tables.statuses, tables.categories, tables.settings].some(isBlankTable)
  ) {
    ops.parseDocument(file.doc); // not a tracker: nothing is added
    await addMissing(file, { columns: false });
  }
  await updateFormatting(file, ops.parseDocument(file.doc).schema);
  await sortRows(file);
}
