/** What every read puts right (excel HLD §4.3): tabs, order, colours, dropdowns, formatting version. */
import { mapHeader } from "@/tracker/columns";
import { parseSettings } from "@/tracker/tabs";
import { orderOf } from "../ops/sorting";
import {
  ensureFormatting,
  isBlankTable,
  parseDocument,
  withSeedTabs,
} from "../ops/table-ops";
import { seededSettings } from "../ops/settings-ops";
import type { Book, Plan } from "./book";
import { dropdownInPlace, replaceDropdown, type Dropdown } from "./dropdowns";
import { expectedRules, replaceRules, rulesInPlace } from "./rule-parts";
import type { Worksheet } from "./ooxml/worksheet";

/** Changes the book only where something is out of place; a file without `Company` or `Title` is left alone. */
export function tidy(book: Book): void {
  const { columns } = mapHeader(book.doc.tables.main[0] ?? []);
  if (columns.Company === undefined || columns.Title === undefined) return;
  seedTabs(book);
  const order = orderOf(book.doc);
  if (order !== null) book.move(order);
  if (columns.Status !== undefined) tidyLook(book);
}

/** Missing or blank side tabs get the seed. */
function seedTabs(book: Book): void {
  const { tables } = book.doc;
  const seeded = withSeedTabs(book.doc).tables;
  const sides: NonNullable<Plan["sides"]> = {};
  if (isBlankTable(tables.statuses)) sides.statuses = seeded.statuses;
  if (isBlankTable(tables.categories)) sides.categories = seeded.categories;
  if (isBlankTable(tables.settings)) sides.settings = seededSettings();
  if (Object.keys(sides).length > 0) book.apply({ sides });
}

function tidyLook(book: Book): void {
  const { doc } = book;
  const { settings } = ensureFormatting(doc).tables;
  if (
    parseSettings(settings).formattingVersion !==
    parseSettings(doc.tables.settings).formattingVersion
  )
    book.apply({ sides: { settings } });

  const { schema } = parseDocument(doc);
  const { styles } = book.wb;
  const main = book.mainSheet;
  const rules = expectedRules(schema, doc.tables.main[0] ?? []);
  if (!rulesInPlace(main, styles, rules))
    book.edit(() => replaceRules(main, styles, rules));

  const { statuses, categories } = book.sides;
  if (statuses === undefined || categories === undefined) return;
  tidyDropdown(book, main, {
    col: (schema.columns.Status as number) + 1,
    source: statuses.title,
    lastRow: schema.statusMode === "single" ? doc.tables.statuses.length : null,
  });
  tidyDropdown(book, book.wb.sheet(statuses.path), {
    col: 2,
    source: categories.title,
    lastRow: doc.tables.categories.length,
  });
}

function tidyDropdown(book: Book, sheet: Worksheet, d: Dropdown): void {
  if (!dropdownInPlace(sheet, d)) book.edit(() => replaceDropdown(sheet, d));
}
