// The tracker in an .xlsx file (excel LLD §7.1). Each operation is one
// read-check-write of the file store; the semantics are those of ops/.
import * as rowOps from "../ops/row-ops";
import { seededSettings, isBlankTable } from "../ops/settings-ops";
import * as ops from "../ops/table-ops";
import { withFormulas, withTyped } from "../ops/formula-cells";
import type { TrackerDocument } from "../ops/table-ops";
import { unsupported } from "../ooxml/compatibility";
import type { Workbook } from "../ooxml/workbook";
import type {
  CellChanges,
  CellValues,
  LoadResult,
  StatusResult,
  TrackerBackend,
} from "../types";
import { applyChange, readDocument } from "./document";
import type { FileStore } from "./file-store";
import { planFormat } from "./tracker-format";
import type { TrackerState, WorkbookChange } from "./types";
import { fileProblem, TrackerError } from "@/errors";
import { todayLocal } from "@/tracker/dates";
import type { TrackerTables } from "@/tracker/parse";
import type { NewRow } from "@/tracker/rows";
import type { SettingKey } from "@/tracker/settings";
import type {
  LabelDef,
  LocalDate,
  RowRef,
  StatusMode,
  UndoRecord,
} from "@/tracker/types";

export interface ExcelBackendOptions {
  today?: () => LocalDate;
  /** Put tabs and formatting in place on load (default); without it a load only sorts. */
  tidyOnLoad?: boolean;
  /** The file's name: then a load of a file that is not a tracker is a file problem. */
  fileName?: string;
}

const read = new WeakMap<Workbook, TrackerState>();

/** The workbook as a tracker, once it is known that a save can keep all of it. */
export function analyze(wb: Workbook): TrackerState {
  let state = read.get(wb);
  if (!state) {
    state = readDocument(wb);
    const what = unsupported(wb, state.main, state.last);
    if (what !== null) throw fileProblem({ reason: "unsupported", what });
    read.set(wb, state);
  }
  return state;
}

const SIDE = ["statuses", "categories", "settings"] as const;

/** The tables of `next` that differ from `doc`'s: what has to be written. */
function changedTables(
  doc: TrackerDocument,
  next: TrackerDocument,
): Partial<TrackerTables> | undefined {
  const out: Partial<TrackerTables> = {};
  const differs = (a: unknown, b: unknown) =>
    JSON.stringify(a) !== JSON.stringify(b);
  if (differs(doc.tables.main[0] ?? [], next.tables.main[0] ?? []))
    out.main = next.tables.main.slice(0, 1);
  for (const side of SIDE)
    if (differs(doc.tables[side], next.tables[side]))
      out[side] = next.tables[side];
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Blank or missing side tabs get their seed. */
function seeded(doc: TrackerDocument): TrackerDocument {
  const next = ops.withSeedTabs(doc);
  if (!isBlankTable(next.tables.settings)) return next;
  return {
    ...next,
    tables: { ...next.tables, settings: seededSettings() },
  };
}

/** `wb` with the change, or `wb` itself when the change is empty. */
function changed(
  wb: Workbook,
  state: TrackerState,
  change: WorkbookChange,
): Workbook {
  return change.edits.length || change.insert || change.order || change.tables
    ? applyChange(wb, change, state)
    : wb;
}

/** Our colour rules, dropdowns and formatting version put in place. */
function formatted(wb: Workbook): Workbook {
  const state = readDocument(wb);
  const { format, settings } = planFormat(wb, state);
  if (!format && !settings) return wb;
  const change: WorkbookChange = { edits: [], format };
  if (settings) change.tables = { settings };
  return applyChange(wb, change, state);
}

/** Every read's tidy pass (excel HLD §5.4); `wb` itself when all is in place. */
export function tidy(wb: Workbook, sortOnly = false): Workbook {
  const state = analyze(wb);
  const full = sortOnly ? state.doc : seeded(state.doc);
  const { order } = ops.sortDocument(full); // SchemaInvalid: not a tracker
  const next = changed(wb, state, {
    edits: [],
    order,
    tables: changedTables(state.doc, full),
  });
  const hasStatus = ops.parseDocument(full).schema.columns.Status !== undefined;
  return sortOnly || !hasStatus ? next : formatted(next);
}

/** The row number after a re-sort; `order` is null when nothing moved. */
const movedTo = (rowNumber: number, order: number[] | null): number =>
  order ? order.indexOf(rowNumber - 2) + 2 : rowNumber;

export class ExcelBackend implements TrackerBackend {
  private readonly today: () => LocalDate;

  constructor(
    private readonly store: FileStore,
    private readonly options: ExcelBackendOptions = {},
  ) {
    this.today = options.today ?? (() => todayLocal(new Date()));
  }

  async load(): Promise<LoadResult> {
    const sortOnly = this.options.tidyOnLoad === false;
    try {
      await this.store.update((wb) => {
        const next = tidy(wb, sortOnly);
        return { workbook: next === wb ? null : next, result: undefined };
      });
      const { workbook, stamp } = await this.store.read();
      return this.store.describe(() => {
        const { doc } = analyze(workbook);
        const { schema, rows, unknownLabels } = ops.parseDocument(doc);
        return {
          schema,
          rows: withTyped(doc, withFormulas(doc, rows)),
          unknownLabels,
          fileStamp: stamp,
        };
      });
    } catch (e) {
      const name = this.options.fileName;
      if (name !== undefined && (e as TrackerError).code === "SchemaInvalid")
        throw fileProblem({ reason: "not-a-tracker" }, name);
      throw e;
    }
  }

  /** One operation: `plan` turns the tracker into a change and a result. */
  private write<T>(
    plan: (state: TrackerState) => {
      change: WorkbookChange | null;
      result: T;
    },
  ): Promise<T> {
    return this.store.update((wb) => {
      const state = analyze(wb);
      const { change, result } = plan(state);
      const next = change ? changed(wb, state, change) : wb;
      return { workbook: next === wb ? null : next, result };
    });
  }

  insertRow(fields: NewRow): Promise<RowRef> {
    return this.write((state) => {
      const { doc, ref } = ops.insertRow(state.doc, fields, this.today());
      const { order } = ops.sortDocument(doc);
      const { columns } = ops.parseDocument(doc).schema;
      const dates = ops.DATE_COLUMNS.flatMap((name) => columns[name] ?? []);
      const rowNumber = order ? order.indexOf(0) + 2 : 2;
      return {
        change: {
          edits: [],
          insert: { cells: doc.tables.main[1] ?? [], dates },
          order,
        },
        result: { ...ref, rowNumber },
      };
    });
  }

  setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
  ): Promise<StatusResult> {
    return this.write((state) => {
      const { doc, result, edits } = ops.setStatus(
        state.doc,
        ref,
        label,
        expected,
        this.today(),
      );
      if (!result.transition.changed) return { change: null, result };
      const { order } = ops.sortDocument(doc);
      const rowNumber = movedTo(result.ref.rowNumber, order);
      return {
        change: { edits, order },
        result: { ...result, ref: { ...result.ref, rowNumber } },
      };
    });
  }

  updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef> {
    return this.write((state) => {
      const {
        doc,
        edits,
        ref: next,
      } = rowOps.updateCells(state.doc, ref, changes, expected);
      if (edits.length === 0) return { change: null, result: ref };
      const order = rowOps.resortsRows(changes)
        ? ops.sortDocument(doc).order
        : null;
      return {
        change: { edits, order },
        result: { ...next, rowNumber: movedTo(next.rowNumber, order) },
      };
    });
  }

  undoStatus(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
  ): Promise<RowRef> {
    return this.write((state) => {
      const {
        doc,
        edits,
        ref: row,
      } = rowOps.undoStatus(state.doc, ref, undo, updatedOn, expected);
      const { order } = ops.sortDocument(doc);
      return {
        change: { edits, order },
        result: { ...row, rowNumber: movedTo(row.rowNumber, order) },
      };
    });
  }

  /** Writes the tables an operation changed; nothing when there are none. */
  private tables(op: (doc: TrackerDocument) => TrackerDocument): Promise<void> {
    return this.write((state) => {
      const tables = changedTables(state.doc, op(state.doc));
      return {
        change: tables ? { edits: [], tables } : null,
        result: undefined,
      };
    });
  }

  ensureSchema(): Promise<void> {
    return this.tables(ops.ensureSchema);
  }

  ensureFormatting(): Promise<void> {
    return this.store.update((wb) => {
      const state = analyze(wb);
      const full = ops.withSeedTabs(state.doc);
      const seededWb = changed(wb, state, {
        edits: [],
        tables: changedTables(state.doc, full),
      });
      const next = formatted(seededWb);
      return { workbook: next === wb ? null : next, result: undefined };
    });
  }

  setStatusMode(mode: StatusMode): Promise<void> {
    return this.tables((doc) => ops.setStatusMode(doc, mode));
  }

  addLabels(defs: LabelDef[]): Promise<void> {
    return this.tables((doc) => ops.addLabels(doc, defs));
  }

  setSetting(key: SettingKey, value: string): Promise<void> {
    return this.tables((doc) => ops.setSetting(doc, key, value));
  }
}
