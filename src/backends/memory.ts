import { todayLocal } from "../tracker/dates";
import type { NewRow } from "../tracker/rows";
import type { LabelDef, LocalDate, RowRef, StatusMode } from "../tracker/types";
import type { SettingKey } from "../tracker/settings";
import { TrackerError, type TrackerErrorCode } from "../errors";
import * as ops from "./table-ops";
import type { TrackerDocument } from "./table-ops";
import type {
  CellChanges,
  CellValues,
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

  constructor(doc?: TrackerDocument, opts?: { today?: () => LocalDate }) {
    this.doc = doc ?? emptyDocument();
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
    return { schema, rows, unknownLabels };
  }

  async insertRow(fields: NewRow): Promise<RowRef> {
    this.check();
    const { doc, ref } = ops.insertRow(this.doc, fields, this.today());
    this.doc = ops.sortDocument(doc).doc;
    return this.finalRef(ref);
  }

  async setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
  ): Promise<StatusResult> {
    this.check();
    const { doc, result } = ops.setStatus(
      this.doc,
      ref,
      label,
      expected,
      this.today(),
    );
    if (!result.transition.changed) {
      this.doc = doc;
      return result;
    }
    this.doc = ops.sortDocument(doc).doc;
    return { ...result, ref: this.finalRef(result.ref) };
  }

  async updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef> {
    this.check();
    this.doc = ops.updateCells(this.doc, ref, changes, expected).doc;
    return this.finalRef(ref);
  }

  /** board HLD §8.2: not implemented yet; the contract compiles with this stub. */
  async undoStatus(): Promise<RowRef> {
    throw new TrackerError("Unknown", "undoStatus is not implemented yet");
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
}
