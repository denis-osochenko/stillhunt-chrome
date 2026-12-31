import { todayLocal } from "@/tracker/dates";
import {
  parseDetails,
  type DetailChange,
  type DetailResult,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import type { NewRow } from "@/tracker/rows";
import type {
  LabelDef,
  LocalDate,
  RowRef,
  StatusMode,
  UndoRecord,
} from "@/tracker/types";
import type { SettingKey } from "@/tracker/settings";
import { TrackerError, type TrackerErrorCode } from "@/errors";
import { applyDetailsEdit, changeDetail } from "./ops/details-ops";
import { typedCells, withFormulas, withTyped } from "./ops/formula-cells";
import * as rowOps from "./ops/row-ops";
import * as ops from "./ops/table-ops";
import type { TrackerDocument } from "./ops/table-ops";
import type {
  CellChanges,
  CellValues,
  DetailOptions,
  LoadResult,
  StatusResult,
  TrackerBackend,
} from "./types";

const emptyDocument = (): TrackerDocument => ({
  tables: { main: [], statuses: [], settings: [], categories: [] },
  rules: [],
});

/** In-memory backend: the contract reference and the fake for service tests. */
export class MemoryBackend implements TrackerBackend {
  doc: TrackerDocument;
  private readonly today: () => LocalDate;
  private pendingFailure: TrackerErrorCode | undefined;

  constructor(
    doc?: TrackerDocument,
    opts?: { today?: () => LocalDate; formulas?: string[] },
  ) {
    this.doc = doc ?? emptyDocument();
    if (opts?.formulas)
      this.doc = { ...this.doc, formulas: new Set(opts.formulas) };
    this.today = opts?.today ?? (() => todayLocal(new Date()));
  }

  /** The next call of any method throws a TrackerError with `code`, once. */
  failNext(code: TrackerErrorCode): void {
    this.pendingFailure = code;
  }

  private check(): void {
    const code = this.pendingFailure;
    if (code === undefined) return;
    this.pendingFailure = undefined;
    throw new TrackerError(code, `Simulated ${code}`);
  }

  /** The document with `typed` derived from its cells (a number or boolean in a user column), so it follows the rows; never stored (board HLD §8.3). */
  private marked(): TrackerDocument {
    return { ...this.doc, typed: typedCells(this.doc.tables.main) };
  }

  /** `ref` with the row number the row has now (rows are found by key). */
  private finalRef(ref: RowRef): RowRef {
    const row = ops
      .parseDocument(this.doc)
      .rows.find((r) => r.ref.key === ref.key);
    return row ? row.ref : ref;
  }

  async load(): Promise<LoadResult> {
    this.check();
    this.doc = ops.sortDocument(this.doc).doc;
    const { schema, rows, unknownLabels } = ops.parseDocument(this.doc);
    return {
      schema,
      rows: withTyped(this.marked(), withFormulas(this.doc, rows)),
      unknownLabels,
      details: parseDetails(this.doc.tables.details),
    };
  }

  async insertRow(fields: NewRow, newUnder?: string): Promise<RowRef> {
    this.check();
    const { doc, ref } = ops.insertRow(
      this.doc,
      fields,
      this.today(),
      newUnder,
    );
    this.doc = ops.sortDocument(doc).doc;
    return this.finalRef(ref);
  }

  async setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
    newUnder?: string,
  ): Promise<StatusResult> {
    this.check();
    const { doc, result } = ops.setStatus(
      this.doc,
      ref,
      label,
      expected,
      this.today(),
      newUnder,
    );
    if (!result.transition.changed) {
      this.doc = doc;
      return result;
    }
    this.doc = ops.sortDocument(doc).doc;
    return { ...result, ref: this.finalRef(result.ref) };
  }

  /** board HLD §8.3: the op returns the ref under the new key; only a new Updated on re-sorts. */
  async updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef> {
    this.check();
    const { doc: edited, ref: next } = rowOps.updateCells(
      this.marked(),
      ref,
      changes,
      expected,
    );
    const doc: TrackerDocument = { ...edited };
    delete doc.typed;
    if (!rowOps.resortsRows(changes)) {
      this.doc = doc;
      return next;
    }
    this.doc = ops.sortDocument(doc).doc;
    return this.finalRef(next);
  }

  /** board HLD §8.2: undo a saved move, then re-sort like setStatus. */
  async undoStatus(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
    added?: LabelDef,
  ): Promise<RowRef> {
    this.check();
    const { doc, ref: row } = rowOps.undoStatus(
      this.doc,
      ref,
      undo,
      updatedOn,
      expected,
      added,
    );
    this.doc = ops.sortDocument(doc).doc;
    return this.finalRef(row);
  }

  async ensureSchema(): Promise<void> {
    this.check();
    this.doc = ops.ensureSchema(this.doc);
  }

  async ensureFormatting(): Promise<void> {
    this.check();
    this.doc = ops.ensureFormatting(this.doc);
  }

  async setStatusMode(mode: StatusMode): Promise<void> {
    this.check();
    this.doc = ops.setStatusMode(this.doc, mode);
  }

  async addLabels(defs: LabelDef[]): Promise<void> {
    this.check();
    this.doc = ops.addLabels(this.doc, defs);
  }

  async setSetting(key: SettingKey, value: string): Promise<void> {
    this.check();
    this.doc = ops.setSetting(this.doc, key, value);
  }

  /** The row data of a removal is its cells, one object each. */
  async changeDetail(
    change: DetailChange,
    { tried, sending }: DetailOptions = {},
  ): Promise<DetailResult> {
    this.check();
    const table = this.doc.tables.details;
    const { edit, details, attempt } = changeDetail(table, change, tried);
    const removed = attempt?.removed;
    if (removed && edit.kind === "delete")
      removed.data = JSON.stringify(
        (table?.[edit.row] ?? []).map((value) => ({ value })),
      );
    const whole =
      edit.kind === "insert" && edit.data !== undefined
        ? {
            ...edit,
            cells: (JSON.parse(edit.data) as { value: Cell }[]).map(
              (c) => c.value,
            ),
          }
        : edit;
    if (attempt) await sending?.(attempt);
    if (edit.kind !== "none")
      this.doc = {
        ...this.doc,
        tables: {
          ...this.doc.tables,
          details: applyDetailsEdit(table, whole),
        },
      };
    return { details };
  }
}
