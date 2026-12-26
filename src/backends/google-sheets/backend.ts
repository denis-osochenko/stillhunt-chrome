import { formattingVersion, headerWidth } from "@/tracker/colors";
import { mapHeader } from "@/tracker/columns";
import { parseDetails } from "@/tracker/details";
import { localDateToSerial, todayLocal } from "@/tracker/dates";
import type { Cell } from "@/tracker/parse";
import type { SettingKey } from "@/tracker/settings";
import { rowToCells, type NewRow } from "@/tracker/rows";
import { parseSettings } from "@/tracker/tabs";
import type {
  LabelDef,
  LocalDate,
  RowRef,
  StatusMode,
  UndoRecord,
} from "@/tracker/types";
import { TrackerError } from "@/errors";
import { withFormulas, withTyped } from "../ops/formula-cells";
import * as detailOps from "../ops/details-ops";
import * as rowOps from "../ops/row-ops";
import * as ops from "../ops/table-ops";
import type {
  CellChanges,
  CellValues,
  LoadResult,
  StatusResult,
  TrackerBackend,
} from "../types";
import type { SheetsClient } from "./client";
import { format, statusValidation } from "./formatting";
import { detailWrite } from "./details";
import { moveRowsRequests } from "./move-rows";
import {
  d2Requests,
  seedCategoriesRequests,
  sideTabRequests,
  withAdded,
} from "./side-tabs";
import { SheetSession, text } from "./sheet-state";
import { finalRowNumber, orderOf, sortRows } from "./sorting";
import { isOurValidation, statusValidationRequest } from "./format-requests";
import {
  insertRowRequests,
  updateRowCellsRequests,
  writeRowsRequest,
} from "./requests";

export { createSheetsTracker, DRIVE_FILES, moveToFolder } from "./provision";

const isLocalDate = (v: unknown): v is LocalDate =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
/** LocalDate strings become serial numbers; anything else is written as is. */
const toSheetDate = (v: Cell): Cell =>
  isLocalDate(v) ? localDateToSerial(v) : v;

/** The edits as request writes; LocalDate values on date cells become serials. */
const sheetWrites = (
  edits: ops.CellEdit[],
): Array<{ col: number; value: Cell; date?: boolean }> =>
  edits.map((e) =>
    e.isDate
      ? { col: e.columnIndex, value: toSheetDate(e.value), date: true }
      : { col: e.columnIndex, value: e.value },
  );

export interface SheetsBackendOptions {
  today?: () => LocalDate;
  /** Run ensureFormatting from load() when the stored Formatting version is stale (default true). */
  formatOnLoad?: boolean;
  /** Sort the rows from load() when they are out of order (default: the value of formatOnLoad). */
  sortOnLoad?: boolean;
}

/** HLD §6.1. Every method re-reads what it needs; each write is one batchUpdate. */
export class SheetsBackend implements TrackerBackend {
  private readonly today: () => LocalDate;
  private readonly session: SheetSession;
  private formatOnLoad: boolean;
  private sortOnLoad: boolean;

  constructor(
    client: SheetsClient,
    spreadsheetId: string,
    opts?: SheetsBackendOptions,
  ) {
    this.session = new SheetSession(client, spreadsheetId);
    this.today = opts?.today ?? (() => todayLocal(new Date()));
    this.formatOnLoad = opts?.formatOnLoad ?? true;
    this.sortOnLoad = opts?.sortOnLoad ?? this.formatOnLoad;
  }

  async load(): Promise<LoadResult> {
    // Read-only loads (formatOnLoad: false) skip the formula read; updateCells asks strictly, undoStatus not at all (board HLD §8.3).
    const state = await this.session.read(false, {
      formulas: this.formatOnLoad,
      typed: true,
    });
    let refused = false; // only this load's refusals are reported (add-page HLD §4.2)
    let doc = state.doc;
    let parsed = ops.parseDocument(doc);
    const { schema } = parsed;
    const statusCol = schema.columns.Status;
    if (
      this.formatOnLoad &&
      statusCol !== undefined &&
      parseSettings(state.doc.tables.settings).formattingVersion !==
        formattingVersion(
          schema.labels,
          statusCol,
          schema.categories,
          headerWidth(state.doc.tables.main[0] ?? []),
        )
    ) {
      try {
        await format(this.session, state);
        // Blank Statuses/Categories tabs were just seeded: report the seeded model.
        doc = ops.withSeedTabs(state.doc);
        parsed = ops.parseDocument(doc);
      } catch (e) {
        // Formatting is cosmetic; the rows were read fine. The next load retries.
        console.warn("Could not update the tracker formatting", e);
        refused = this.noteForbidden(e) || refused;
      }
    }
    if (this.sortOnLoad) {
      try {
        const sorted = await sortRows(this.session, state);
        if (sorted) {
          doc = sorted;
          parsed = ops.parseDocument(doc);
        }
      } catch (e) {
        // Sorting is cosmetic too: show the rows as they are; the next load retries.
        console.warn("Could not sort the tracker rows", e);
        refused = this.noteForbidden(e) || refused;
      }
    }
    return {
      schema: parsed.schema,
      rows: withTyped(doc, withFormulas(doc, parsed.rows)),
      unknownLabels: parsed.unknownLabels,
      mainTabId: state.main.sheetId,
      details: parseDetails(state.doc.tables.details ?? []),
      ...(refused ? { writeRefused: true as const } : {}),
    };
  }

  /**
   * A view-only sheet refuses every batchUpdate; stop trying (and warning) on each load; the service decides (add-page HLD §4).
   * 429 maps to Offline (no status), so rate limits never trip this.
   */
  private noteForbidden(e: unknown): boolean {
    if (!(e instanceof TrackerError && e.code === "Forbidden")) return false;
    this.formatOnLoad = false;
    this.sortOnLoad = false;
    return true;
  }

  insertRow(fields: NewRow): Promise<RowRef> {
    return this.session.retryStale(() => this.insertRowOnce(fields));
  }

  private async insertRowOnce(fields: NewRow): Promise<RowRef> {
    const state = await this.session.read();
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
    const cells = rowToCells(filled, schema.columns, width).map((c, i) =>
      dateCols.includes(i) ? toSheetDate(c) : c,
    );
    const order = orderOf(after);
    await this.session.batchUpdate([
      ...insertRowRequests(state.main.sheetId, cells, dateCols),
      ...(order ? moveRowsRequests(state.main.sheetId, order) : []),
    ]);
    return { ...ref, rowNumber: finalRowNumber(ref.rowNumber, order) };
  }

  setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
  ): Promise<StatusResult> {
    return this.session.retryStale(() =>
      this.setStatusOnce(ref, label, expected),
    );
  }

  private async setStatusOnce(
    ref: RowRef,
    label: string,
    expected: string[],
  ): Promise<StatusResult> {
    const state = await this.session.read();
    const {
      doc: after,
      result,
      edits,
    } = ops.setStatus(state.doc, ref, label, expected, this.today());
    if (!result.transition.changed) return result;
    const order = orderOf(after);
    await this.session.batchUpdate([
      ...updateRowCellsRequests(
        state.main.sheetId,
        result.ref.rowNumber - 1,
        sheetWrites(edits),
      ),
      ...(order ? moveRowsRequests(state.main.sheetId, order) : []),
    ]);
    return {
      ...result,
      ref: {
        ...result.ref,
        rowNumber: finalRowNumber(result.ref.rowNumber, order),
      },
    };
  }

  updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef> {
    return this.session.retryStale(() =>
      this.updateCellsOnce(ref, changes, expected),
    );
  }

  private async updateCellsOnce(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef> {
    // board HLD §8.3: a write reads the typed marks only; the shown text is needed just to compare an `expected` cell that is not among the changes.
    const compares = Object.keys(expected).some((k) => !(k in changes));
    const state = await this.session.read(false, {
      formulas: "strict",
      typed: compares ? true : "marks",
    });
    // SchemaInvalid / RowNotFound / AmbiguousRow / FormulaCell / TypedCell / Conflict
    // board HLD §8.3: the ref carries the new key after a Company/Title change; only a new Updated on re-sorts.
    const {
      doc: after,
      edits,
      ref: next,
    } = rowOps.updateCells(state.doc, ref, changes, expected);
    const first = edits[0];
    if (first === undefined) return ref;
    const order = rowOps.resortsRows(changes) ? orderOf(after) : null;
    await this.session.batchUpdate([
      ...updateRowCellsRequests(
        state.main.sheetId,
        first.rowIndex,
        sheetWrites(edits),
      ),
      ...(order ? moveRowsRequests(state.main.sheetId, order) : []),
    ]);
    return order
      ? { ...next, rowNumber: finalRowNumber(next.rowNumber, order) }
      : next;
  }

  undoStatus(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
  ): Promise<RowRef> {
    return this.session.retryStale(() =>
      this.undoStatusOnce(ref, undo, updatedOn, expected),
    );
  }

  /** board HLD §8.2: the cells and the re-sort moves in one batchUpdate, like setStatus. */
  private async undoStatusOnce(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
  ): Promise<RowRef> {
    const state = await this.session.read();
    // SchemaInvalid / RowNotFound / AmbiguousRow / Conflict
    const {
      doc: after,
      edits,
      ref: row,
    } = rowOps.undoStatus(state.doc, ref, undo, updatedOn, expected);
    const order = orderOf(after);
    await this.session.batchUpdate([
      ...updateRowCellsRequests(
        state.main.sheetId,
        row.rowNumber - 1,
        sheetWrites(edits),
      ),
      ...(order ? moveRowsRequests(state.main.sheetId, order) : []),
    ]);
    return { ...row, rowNumber: finalRowNumber(row.rowNumber, order) };
  }

  ensureSchema(): Promise<void> {
    return this.session.retryStale(() => this.ensureSchemaOnce());
  }

  private async ensureSchemaOnce(): Promise<void> {
    let state = await this.session.read(true); // fresh grid size
    const next = ops.ensureSchema(state.doc);
    const requests: object[] = [];
    let structural = false;
    const before = state.doc.tables.main[0] ?? [];
    const after = next.tables.main[0] ?? [];
    let first = 0;
    while (first < after.length && text(after[first]) === text(before[first]))
      first++;
    if (first < after.length) {
      const columnCount =
        state.main.gridProperties?.columnCount ?? after.length;
      if (after.length > columnCount) {
        requests.push({
          appendDimension: {
            sheetId: state.main.sheetId,
            dimension: "COLUMNS",
            length: after.length - columnCount,
          },
        });
        structural = true;
      }
      requests.push(
        writeRowsRequest(state.main.sheetId, 0, first, [after.slice(first)]),
      );
    }
    for (const tab of ["statuses", "settings"] as const) {
      const side = sideTabRequests(state, tab, next.tables[tab]);
      state = withAdded(state, side);
      if (side.added || side.requests.length > 0) {
        requests.push(...side.requests);
        structural ||= side.added;
      }
    }
    const categories = seedCategoriesRequests(state);
    requests.push(...categories.requests);
    structural ||= categories.added;
    await this.session.batchUpdate(requests, structural);
  }

  ensureFormatting(): Promise<void> {
    return this.session.retryStale(() => this.ensureFormattingOnce());
  }

  private async ensureFormattingOnce(): Promise<void> {
    await format(this.session, await this.session.read());
  }

  setStatusMode(mode: StatusMode): Promise<void> {
    return this.session.retryStale(() => this.setStatusModeOnce(mode));
  }

  private async setStatusModeOnce(mode: StatusMode): Promise<void> {
    let state = await this.session.read();
    const next = ops.setStatusMode(state.doc, mode);
    const settings = sideTabRequests(state, "settings", next.tables.settings);
    state = withAdded(state, settings);
    const requests = [...settings.requests];
    let structural = settings.added;
    const statusCol = mapHeader(state.doc.tables.main[0] ?? []).columns.Status;
    if (statusCol !== undefined) {
      const current = await statusValidation(this.session, state, statusCol);
      if (mode === "single" && current === null) {
        const d2 = d2Requests(state, statusCol);
        requests.push(...d2.requests);
        structural ||= d2.added;
      }
      if (mode === "history" && current !== null && isOurValidation(current))
        requests.push(
          statusValidationRequest(state.main.sheetId, statusCol, false),
        );
    }
    await this.session.batchUpdate(requests, structural);
  }

  addLabels(defs: LabelDef[]): Promise<void> {
    return this.session.retryStale(() => this.addLabelsOnce(defs));
  }

  private async addLabelsOnce(defs: LabelDef[]): Promise<void> {
    const state = await this.session.read();
    const next = ops.addLabels(state.doc, defs);
    const side = sideTabRequests(state, "statuses", next.tables.statuses);
    await this.session.batchUpdate(side.requests, side.added);
  }

  setSetting(key: SettingKey, value: string): Promise<void> {
    return this.session.retryStale(() => this.setSettingOnce(key, value));
  }

  /** my-details HLD §5: the five detail writes; each is one fresh read and one batchUpdate. */
  renameDetail(name: string, newName: string): Promise<void> {
    return detailWrite(this.session, (doc) =>
      detailOps.renameDetail(doc, name, newName),
    );
  }

  setDetailValue(name: string, value: string): Promise<void> {
    return detailWrite(this.session, (doc) =>
      detailOps.setDetailValue(doc, name, value),
    );
  }

  addDetail(name: string, value: string): Promise<void> {
    return detailWrite(this.session, (doc) =>
      detailOps.addDetail(doc, name, value),
    );
  }

  removeDetail(name: string): Promise<void> {
    return detailWrite(this.session, (doc) =>
      detailOps.removeDetail(doc, name),
    );
  }

  restoreDetail(
    name: string,
    value: string,
    after: string | null,
  ): Promise<void> {
    return detailWrite(this.session, (doc) =>
      detailOps.restoreDetail(doc, name, value, after),
    );
  }

  /** add-page HLD §6: only the Settings cells change; no sort, no formatting. */
  private async setSettingOnce(key: SettingKey, value: string): Promise<void> {
    const state = await this.session.read();
    const next = ops.setSetting(state.doc, key, value); // SchemaInvalid
    const side = sideTabRequests(state, "settings", next.tables.settings);
    await this.session.batchUpdate(side.requests, side.added);
  }
}
