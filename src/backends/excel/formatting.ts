/** Tabs, colours and dropdowns of a tracker file: what every read brings up to date (PRD §5). */
import { categoriesNamesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { formattingVersion, headerWidth, ruleSpecs } from "@/tracker/colors";
import { mapHeader } from "@/tracker/columns";
import { SEED_LABELS } from "@/tracker/labels";
import type { Cell } from "@/tracker/parse";
import { parseSettings, statusesTable } from "@/tracker/tabs";
import { seededSettings, upsertSetting } from "../ops/settings-ops";
import * as ops from "../ops/table-ops";
import { updateColorRules } from "./color-rules";
import { DropdownList } from "./dropdowns";
import { setWidths, styleHeader } from "./look";
import type { Sheet } from "./ooxml/sheet";
import { SIDE_TITLES, type SideTab, type TrackerFile } from "./tracker-file";

const COLOR_COLUMN = 1;
const CATEGORY_COLUMN = 1;
const WIDTHS: Record<SideTab, number[]> = {
  statuses: [28, 16],
  settings: [28, 44],
  categories: [16, 10, 52],
};

/** The tab, added with its header look when missing, holding `table`. */
export function ensureTab(
  file: TrackerFile,
  tab: SideTab,
  table: Cell[][],
): Sheet {
  const found = file.side(tab);
  const sheet = found ?? file.wb.addSheet(SIDE_TITLES[tab]);
  file.writeTable(sheet, table);
  if (found === undefined) {
    styleHeader(file.wb, sheet, table[0]?.length ?? 1);
    setWidths(sheet, new Map(WIDTHS[tab].map((w, i) => [i, w])));
  }
  return sheet;
}

function categoryDropdown(file: TrackerFile): DropdownList | undefined {
  const statuses = file.side("statuses");
  const categories = file.side("categories");
  return statuses === undefined || categories === undefined
    ? undefined
    : new DropdownList(file.wb, statuses, CATEGORY_COLUMN, categories);
}

export function statusDropdown(file: TrackerFile): DropdownList | undefined {
  const statusCol = mapHeader(file.wb.table(file.main)[0] ?? []).columns.Status;
  const statuses = file.side("statuses");
  return statusCol === undefined || statuses === undefined
    ? undefined
    : new DropdownList(file.wb, file.main, statusCol, statuses);
}

/** Missing and blank tabs get their seed; a tab with only a header stays as it is. */
export function ensureTabs(
  file: TrackerFile,
  settings: Cell[][] = seededSettings(),
): void {
  const { tables } = file.document();
  const newStatuses = file.side("statuses") === undefined;
  if (ops.isBlankTable(tables.statuses))
    ensureTab(file, "statuses", statusesTable(SEED_LABELS));
  if (ops.isBlankTable(tables.categories)) {
    const sheet = ensureTab(file, "categories", categoriesNamesTable());
    SEED_CATEGORIES.forEach(({ color }, i) => {
      if (color === null) return;
      const style = sheet.style(i + 2, COLOR_COLUMN);
      sheet.setStyle(
        i + 2,
        COLOR_COLUMN,
        file.wb.styles.withFill(style, color),
      );
    });
  }
  if (ops.isBlankTable(tables.settings)) ensureTab(file, "settings", settings);
  if (newStatuses) categoryDropdown(file)?.add();
}

/**
 * Colour rules, the Formatting version and our dropdowns. The Status
 * dropdown is added only together with a new version, so one the user
 * removed does not come back on every read.
 */
export function ensureFormatting(file: TrackerFile, settings?: Cell[][]): void {
  ensureTabs(file, settings);
  const doc = file.document();
  const { schema } = ops.parseDocument(doc);
  const statusCol = schema.columns.Status;
  if (statusCol === undefined) return;
  const width = headerWidth(doc.tables.main[0] ?? []);
  updateColorRules(
    file.wb,
    file.main,
    ruleSpecs(schema.labels, schema.categories),
    statusCol,
    width,
  );
  const version = formattingVersion(
    schema.labels,
    statusCol,
    schema.categories,
    width,
  );
  const isNew =
    parseSettings(doc.tables.settings).formattingVersion !== version;
  if (isNew)
    ensureTab(
      file,
      "settings",
      upsertSetting(doc.tables.settings, "Formatting version", version),
    );
  const status = statusDropdown(file);
  if (isNew && schema.statusMode === "single" && status?.exists() === false)
    status.add();
  status?.repair();
  categoryDropdown(file)?.repair();
}

/** After labels were added: the Status dropdown lists them too. */
export function repairDropdowns(file: TrackerFile): void {
  statusDropdown(file)?.repair();
  categoryDropdown(file)?.repair();
}
