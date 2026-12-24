/**
 * The Excel-file backend (PRD §5, HLD §6.1): "the file is the tracker". Every
 * method re-reads the file, applies the pure ops, writes only the cells that
 * changed and saves once. Row moves are physical; a workbook that holds
 * position-dependent content (a formula, a chart, a defined name) is refused
 * with the §4.4 message when a move would break its references, so references
 * keep pointing at the same jobs or the file is never damaged.
 */
import { mapHeader } from "@/tracker/columns";
import { formattingVersion, headerWidth } from "@/tracker/colors";
import { localDateToSerial, todayLocal } from "@/tracker/dates";
import type { Cell } from "@/tracker/parse";
import { rowToCells, type NewRow } from "@/tracker/rows";
import type { SettingKey } from "@/tracker/settings";
import { sortOrder } from "@/tracker/sort";
import { parseSettings } from "@/tracker/tabs";
import type {
  LabelDef,
  LocalDate,
  RowRef,
  StatusMode,
  UndoRecord,
} from "@/tracker/types";
import { TrackerError, toErrorInfo, type TrackerErrorInfo } from "@/errors";
import { withFormulas, withTyped } from "../ops/formula-cells";
import * as rowOps from "../ops/row-ops";
import * as ops from "../ops/table-ops";
import type {
  CellChanges,
  CellValues,
  LoadResult,
  StatusResult,
  TrackerBackend,
} from "../types";
import {
  readError,
  unkeepableError,
  UnkeepableError,
  writeError,
} from "./errors";
import type { ExcelFile } from "./file";
import { formatBook, isLocalDate, writeEdits, writeSide } from "./format";
import { ensureDateStyle } from "./styles";
import { setListDropdown } from "./sheetfmt";
import {
  appendRow,
  insertRow as insertSheetRow,
  reorderRows,
  setCellValue,
} from "./mutate";
import { writeXlsx, type XlSheet, type Xlsx } from "./xlsx";
import {
  formulaSideTabs,
  positionRefKinds,
  readWorkbook,
  STATUSES_TITLE,
  type WorkbookState,
} from "./workbook";

const text = (v: Cell | undefined): string => String(v ?? "").trim();

/** Rows of a table with position i holding the row that was at `order[i]`. */
function applyOrder<T>(rows: readonly T[], order: number[]): T[] {
  return order.map((i) => rows[i] as T);
}

/** The sheet row a document row ends at after `order` is applied (sheets are 1-based). */
function finalRowNumber(rowNumber: number, order: number[] | null): number {
  if (order === null) return rowNumber;
  const pos = order.indexOf(rowNumber - 2);
  return pos === -1 ? rowNumber : pos + 2;
}

export interface ExcelBackendOptions {
  today?: () => LocalDate;
  /** Run the formatting from load() when the stored Formatting version is stale (default true). */
  formatOnLoad?: boolean;
  /** Sort the rows from load() when they are out of order (default: the value of formatOnLoad). */
  sortOnLoad?: boolean;
}

/** HLD §6.1 for `.xlsx` files. Every method re-reads the file and saves once. */
export class ExcelBackend implements TrackerBackend {
  private readonly file: ExcelFile;
  private readonly today: () => LocalDate;
  private readonly formatOnLoad: boolean;
  private readonly sortOnLoad: boolean;

  constructor(file: ExcelFile, opts?: ExcelBackendOptions) {
    this.file = file;
    this.today = opts?.today ?? (() => todayLocal(new Date()));
    this.formatOnLoad = opts?.formatOnLoad ?? true;
    this.sortOnLoad = opts?.sortOnLoad ?? this.formatOnLoad;
  }

  private async readState(): Promise<WorkbookState> {
    try {
      return await readWorkbook(await this.file.read());
    } catch (e) {
      throw readError(this.file.name, e);
    }
  }

  /** Saves when a part changed; a clean file is never written (PRD §5). */
  private async save(state: WorkbookState): Promise<void> {
    if (state.book.dirty.size === 0) return;
    const bytes = await writeXlsx(state.book);
    try {
      await this.file.write(bytes);
    } catch (e) {
      throw writeError(this.file.name, e);
    }
  }

  /**
   * A cosmetic write was refused because the file is locked or access was
   * withdrawn: tell the service (add-page HLD §4.2, PRD §7). The next load
   * tries again — a file that becomes writable formats and sorts again.
   */
  private noteReadOnly(e: unknown): boolean {
    return (
      e instanceof TrackerError &&
      (e.code === "ReadOnly" || e.code === "NoFileAccess")
    );
  }

  /** The sort order of a document, null when the rows are already in order. */
  private orderOf(doc: ops.TrackerDocument): number[] | null {
    const sortDoc = ops.withSeedTabs(doc);
    const { schema } = ops.parseDocument(sortDoc);
    return sortOrder(
      doc.tables.main,
      schema.columns,
      schema.labels,
      schema.categories,
    );
  }

  /**
   * Moves the sheet's rows and returns the document with its formula and typed
   * keys rekeyed. Never called for a workbook that holds a formula anywhere.
   */
  private reorder(
    state: WorkbookState,
    after: ops.TrackerDocument,
    order: number[],
  ): ops.TrackerDocument {
    reorderRows(state.book, state.tabs.main, order);
    const main: Cell[][] = [
      after.tables.main[0] ?? [],
      ...applyOrder(after.tables.main.slice(1), order),
    ];
    const next: ops.TrackerDocument = {
      ...after,
      tables: { ...after.tables, main },
    };
    const rekey = (key: string): string => {
      const [r, c] = key.split(":");
      const pos = order.indexOf(Number(r) - 1);
      return pos === -1 ? key : `${pos + 1}:${c}`;
    };
    if (after.formulas !== undefined)
      next.formulas = new Set([...after.formulas].map(rekey));
    if (after.typed !== undefined)
      next.typed = new Map([...after.typed].map(([k, v]) => [rekey(k), v]));
    return next;
  }

  async load(): Promise<LoadResult> {
    const state = await this.readState();
    let refused = false;
    let writeErrorInfo: TrackerErrorInfo | undefined;
    let doc = state.doc;
    let parsed = ops.parseDocument(doc);
    const { schema } = parsed;
    const statusCol = schema.columns.Status;
    if (
      this.formatOnLoad &&
      statusCol !== undefined &&
      parseSettings(doc.tables.settings).formattingVersion !==
        formattingVersion(
          schema.labels,
          statusCol,
          schema.categories,
          headerWidth(doc.tables.main[0] ?? []),
        )
    ) {
      try {
        formatBook(state, ops.withSeedTabs(doc));
        await this.save(state);
        // Blank Statuses/Categories tabs were just seeded: report the seeded model.
        doc = ops.withSeedTabs(doc);
        parsed = ops.parseDocument(doc);
      } catch (e) {
        // Formatting is cosmetic; the rows were read fine. The next load retries.
        console.warn("Could not update the tracker formatting", e);
        refused = this.noteReadOnly(e) || refused;
        writeErrorInfo ??= toErrorInfo(e);
      }
    }
    if (this.sortOnLoad) {
      try {
        const sorted = await this.loadSort(state);
        if (sorted !== null) {
          doc = sorted;
          parsed = ops.parseDocument(doc);
        }
      } catch (e) {
        // A file with references that sorting would break is refused, not
        // degraded (PRD §5 References, §4.4): it is not a compatible file.
        if (e instanceof UnkeepableError) throw e;
        // Sorting is cosmetic too: show the rows as they are; the next load retries.
        console.warn("Could not sort the tracker rows", e);
        refused = this.noteReadOnly(e) || refused;
        writeErrorInfo ??= toErrorInfo(e);
      }
    }
    return {
      schema: parsed.schema,
      rows: withTyped(doc, withFormulas(doc, parsed.rows)),
      unknownLabels: parsed.unknownLabels,
      ...(refused ? { writeRefused: true as const } : {}),
      ...(writeErrorInfo !== undefined ? { writeError: writeErrorInfo } : {}),
    };
  }

  /**
   * Sorts the file's rows when they are out of order and returns the sorted
   * document; null when nothing moved. A workbook with position-dependent
   * content is refused when the sort would move rows under its references
   * (PRD §5 References): the file is then not compatible.
   */
  private async loadSort(
    state: WorkbookState,
  ): Promise<ops.TrackerDocument | null> {
    const sortDoc = ops.withSeedTabs(state.doc);
    const order = this.orderOf(sortDoc);
    if (order === null) return null;
    const kinds = positionRefKinds(state.book);
    if (kinds.length > 0)
      throw unkeepableError(this.file.name, kinds.join(", "));
    const sorted = this.reorder(state, sortDoc, order);
    await this.save(state);
    return sorted;
  }

  async insertRow(fields: NewRow): Promise<RowRef> {
    const state = await this.readState();
    const {
      doc: after,
      ref,
      fields: filled,
    } = ops.insertRow(state.doc, fields, this.today()); // Duplicate / SchemaInvalid
    const { schema } = ops.parseDocument(state.doc);
    const width = (state.doc.tables.main[0] ?? []).length;
    const dateCols = ops.DATE_COLUMNS.map((c) => schema.columns[c]).filter(
      (i): i is number => i !== undefined,
    );
    const cells = rowToCells(filled, schema.columns, width);
    const kinds = positionRefKinds(state.book);
    if (kinds.length > 0) {
      // PRD §5 References: rows never move under references, so the row may
      // only land after the last one — and only when that is where the sort
      // puts it. Anything else would break a reference: refuse the file.
      const main = after.tables.main;
      const appended: ops.TrackerDocument = {
        ...after,
        tables: {
          ...after.tables,
          main: [main[0] ?? [], ...main.slice(2), main[1] ?? []],
        },
      };
      if (this.orderOf(appended) !== null)
        throw unkeepableError(this.file.name, kinds.join(", "));
      const rowNumber = appendRow(state.book, state.tabs.main);
      this.writeRow(state.book, state.tabs.main, rowNumber, cells, dateCols);
      await this.save(state);
      return { ...ref, rowNumber };
    }
    insertSheetRow(state.book, state.tabs.main, 2);
    this.writeRow(state.book, state.tabs.main, 2, cells, dateCols);
    const order = this.orderOf(after);
    let rowNumber = ref.rowNumber;
    if (order !== null) {
      reorderRows(state.book, state.tabs.main, order);
      rowNumber = finalRowNumber(ref.rowNumber, order);
    }
    await this.save(state);
    return { ...ref, rowNumber };
  }

  /**
   * Writes one new row's cells. A date column gets its serial value and the
   * date format, so the cell reads as a date in Excel (PRD §5).
   */
  private writeRow(
    book: Xlsx,
    sheet: XlSheet,
    rowNumber: number,
    cells: Cell[],
    dateCols: readonly number[],
  ): void {
    cells.forEach((c, i) => {
      if (dateCols.includes(i) && isLocalDate(c)) {
        setCellValue(book, sheet, rowNumber, i, localDateToSerial(c));
        ensureDateStyle(book, sheet, rowNumber, i);
      } else {
        setCellValue(book, sheet, rowNumber, i, c);
      }
    });
  }

  async setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
  ): Promise<StatusResult> {
    const state = await this.readState();
    const {
      doc: after,
      result,
      edits,
    } = ops.setStatus(state.doc, ref, label, expected, this.today());
    if (!result.transition.changed) return result;
    const order = this.orderOf(after);
    const kinds = positionRefKinds(state.book);
    if (order !== null && kinds.length > 0)
      throw unkeepableError(this.file.name, kinds.join(", "));
    writeEdits(state.book, state.tabs.main, edits);
    if (order !== null) reorderRows(state.book, state.tabs.main, order);
    await this.save(state);
    return {
      ...result,
      ref: {
        ...result.ref,
        rowNumber: finalRowNumber(result.ref.rowNumber, order),
      },
    };
  }

  async updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef> {
    const state = await this.readState();
    // SchemaInvalid / RowNotFound / AmbiguousRow / FormulaCell / TypedCell / Conflict
    const {
      doc: after,
      edits,
      ref: next,
    } = rowOps.updateCells(state.doc, ref, changes, expected);
    if (edits.length === 0) return ref;
    // board HLD §8.3: only a new Updated on re-sorts.
    const order = rowOps.resortsRows(changes) ? this.orderOf(after) : null;
    const kinds = positionRefKinds(state.book);
    if (order !== null && kinds.length > 0)
      throw unkeepableError(this.file.name, kinds.join(", "));
    writeEdits(state.book, state.tabs.main, edits);
    if (order !== null) reorderRows(state.book, state.tabs.main, order);
    await this.save(state);
    return { ...next, rowNumber: finalRowNumber(next.rowNumber, order) };
  }

  async undoStatus(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
  ): Promise<RowRef> {
    const state = await this.readState();
    // SchemaInvalid / RowNotFound / AmbiguousRow / Conflict
    const {
      doc: after,
      edits,
      ref: row,
    } = rowOps.undoStatus(state.doc, ref, undo, updatedOn, expected);
    const order = this.orderOf(after);
    const kinds = positionRefKinds(state.book);
    if (order !== null && kinds.length > 0)
      throw unkeepableError(this.file.name, kinds.join(", "));
    writeEdits(state.book, state.tabs.main, edits);
    if (order !== null) reorderRows(state.book, state.tabs.main, order);
    await this.save(state);
    return { ...row, rowNumber: finalRowNumber(row.rowNumber, order) };
  }

  async ensureSchema(): Promise<void> {
    const state = await this.readState();
    const next = ops.ensureSchema(state.doc);
    const before = state.doc.tables.main[0] ?? [];
    const after = next.tables.main[0] ?? [];
    let first = 0;
    while (first < after.length && text(after[first]) === text(before[first]))
      first++;
    for (let c = first; c < after.length; c++)
      setCellValue(state.book, state.tabs.main, 1, c, after[c] ?? "");
    for (const key of ["statuses", "settings", "categories"] as const)
      writeSide(state, key, next.tables[key]);
    await this.save(state);
  }

  async ensureFormatting(): Promise<void> {
    const state = await this.readState();
    // Side-tab formulas would be replaced by the positional write: refuse the file (PRD §4.4).
    const stray = formulaSideTabs(state.book, state.tabs);
    if (stray.length > 0)
      throw unkeepableError(this.file.name, stray.join(", "));
    const next = ops.ensureFormatting(state.doc);
    formatBook(state, next);
    await this.save(state);
  }

  async setStatusMode(mode: StatusMode): Promise<void> {
    const state = await this.readState();
    const next = ops.setStatusMode(state.doc, mode);
    writeSide(state, "settings", next.tables.settings);
    const statusCol = mapHeader(state.doc.tables.main[0] ?? []).columns.Status;
    if (statusCol !== undefined)
      setListDropdown(
        state.book,
        state.tabs.main,
        statusCol,
        mode === "single",
        STATUSES_TITLE,
      );
    await this.save(state);
  }

  async addLabels(defs: LabelDef[]): Promise<void> {
    const state = await this.readState();
    const next = ops.addLabels(state.doc, defs);
    writeSide(state, "statuses", next.tables.statuses);
    await this.save(state);
  }

  /** add-page HLD §6: only the Settings cells change; no sort, no formatting. */
  async setSetting(key: SettingKey, value: string): Promise<void> {
    const state = await this.readState();
    const next = ops.setSetting(state.doc, key, value); // SchemaInvalid
    writeSide(state, "settings", next.tables.settings);
    await this.save(state);
  }
}
