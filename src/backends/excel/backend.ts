import { mapHeader } from "@/tracker/columns";
import { todayLocal } from "@/tracker/dates";
import { rowToCells, type NewRow } from "@/tracker/rows";
import type { SettingKey } from "@/tracker/settings";
import type {
  LabelDef,
  LocalDate,
  RowRef,
  StatusMode,
  UndoRecord,
} from "@/tracker/types";
import { withFormulas, withTyped } from "../ops/formula-cells";
import * as rowOps from "../ops/row-ops";
import { finalRowNumber, orderOf } from "../ops/sorting";
import * as ops from "../ops/table-ops";
import type {
  CellChanges,
  CellValues,
  LoadResult,
  StatusResult,
  TrackerBackend,
} from "../types";
import {
  asFileProblem,
  fileProblem,
  at,
  REASONS,
  versionOf,
  type FileStore,
} from "./file-store";
import {
  ensureFormatting,
  ensureTab,
  ensureTabs,
  repairDropdowns,
  statusDropdown,
} from "./formatting";
import { setWidths } from "./look";
import { WorkbookError } from "./ooxml/errors";
import { TrackerFile } from "./tracker-file";

/** Tries of a save when the file keeps changing between the read and the write. */
const TRIES = 4;
const DATE_WIDTH = 12;

export interface ExcelBackendOptions {
  today?: () => LocalDate;
  /** Bring tabs, colours and dropdowns up to date from load() (default true). */
  formatOnLoad?: boolean;
}

/**
 * The tracker in one .xlsx file. Every method reads the file, applies its
 * change to what it finds and replaces the file whole, or fails and leaves it.
 */
export class ExcelBackend implements TrackerBackend {
  private readonly today: () => LocalDate;
  private readonly formatOnLoad: boolean;

  constructor(
    /** Looks the file up on every use: its handle may be stored anew. */
    private readonly open: () => Promise<FileStore>,
    opts?: ExcelBackendOptions,
  ) {
    this.today = opts?.today ?? (() => todayLocal(new Date()));
    this.formatOnLoad = opts?.formatOnLoad ?? true;
  }

  async version(): Promise<string> {
    return (await this.open()).version();
  }

  /**
   * Runs `change` on the file as it is now and saves it when anything
   * changed. `version` is that of the content the result was made from: the
   * file may be another one by the time the caller looks.
   */
  private async run<T>(
    change: (file: TrackerFile) => T,
  ): Promise<{ result: T; version: string }> {
    const store = await this.open();
    for (let n = 0; n < TRIES; n++) {
      const before = await store.read();
      try {
        const file = await TrackerFile.open(before.bytes).catch(
          (e: unknown) => {
            throw asFileProblem(e);
          },
        );
        const result = change(file);
        if (!file.changed) return { result, version: before.version };
        const bytes = await file.save();
        if (await store.replace(before, bytes))
          return { result, version: versionOf(bytes) };
      } catch (e) {
        // A tracker error is the op's own answer; a workbook error means the file can't take the change.
        throw at(
          before.version,
          e instanceof WorkbookError ? asFileProblem(e) : e,
        );
      }
    }
    throw fileProblem(REASONS.busy);
  }

  private async withFile<T>(change: (file: TrackerFile) => T): Promise<T> {
    return (await this.run(change)).result;
  }

  /** PRD §5: every read tidies the file and writes it only when something was out of place. */
  async load(): Promise<LoadResult> {
    const { result, version } = await this.run((file) => {
      ops.parseDocument(file.document()); // SchemaInvalid: a file without the columns is not written
      if (this.formatOnLoad) ensureFormatting(file);
      const order = orderOf(file.document());
      if (order !== null) file.sort(order);
      const doc = file.document();
      const { schema, rows, unknownLabels } = ops.parseDocument(doc);
      return {
        schema,
        rows: withTyped(doc, withFormulas(doc, rows)),
        unknownLabels,
      };
    });
    return { ...result, version };
  }

  insertRow(fields: NewRow): Promise<RowRef> {
    return this.withFile((file) => {
      const doc = file.document();
      const {
        doc: after,
        ref,
        fields: filled,
      } = ops.insertRow(doc, fields, this.today()); // Duplicate / SchemaInvalid
      const header = doc.tables.main[0] ?? [];
      const { columns } = mapHeader(header);
      const dates = ops.DATE_COLUMNS.map((c) => columns[c]).filter(
        (i): i is number => i !== undefined,
      );
      const rowNumber = file.addRow(
        rowToCells(filled, columns, header.length),
        orderOf(after),
        dates,
      );
      return { ...ref, rowNumber };
    });
  }

  /** Writes the edits, then sorts; returns the final number of the row. */
  private apply(
    file: TrackerFile,
    edits: readonly ops.CellEdit[],
    rowNumber: number,
    order: number[] | null,
  ): number {
    file.edit(edits);
    if (order !== null) file.sort(order);
    return finalRowNumber(rowNumber, order);
  }

  setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
  ): Promise<StatusResult> {
    return this.withFile((file) => {
      const {
        doc: after,
        result,
        edits,
      } = ops.setStatus(file.document(), ref, label, expected, this.today());
      if (!result.transition.changed) return result;
      const rowNumber = this.apply(
        file,
        edits,
        result.ref.rowNumber,
        orderOf(after),
      );
      return { ...result, ref: { ...result.ref, rowNumber } };
    });
  }

  updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef> {
    return this.withFile((file) => {
      const {
        doc: after,
        edits,
        ref: next,
      } = rowOps.updateCells(file.document(), ref, changes, expected);
      if (edits.length === 0) return ref;
      const order = rowOps.resortsRows(changes) ? orderOf(after) : null;
      return {
        ...next,
        rowNumber: this.apply(file, edits, next.rowNumber, order),
      };
    });
  }

  undoStatus(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
  ): Promise<RowRef> {
    return this.withFile((file) => {
      const {
        doc: after,
        edits,
        ref: row,
      } = rowOps.undoStatus(file.document(), ref, undo, updatedOn, expected);
      return {
        ...row,
        rowNumber: this.apply(file, edits, row.rowNumber, orderOf(after)),
      };
    });
  }

  ensureSchema(): Promise<void> {
    return this.withFile((file) => {
      const before = file.document().tables.main;
      const next = ops.ensureSchema(file.document()).tables.main;
      file.writeTable(file.main, [next[0] ?? []]);
      const added = (next[0] ?? []).length - (before[0] ?? []).length;
      if (added > 0) {
        const { columns } = mapHeader(next[0] ?? []);
        const look = file.main.style(1, columns.Company ?? 0);
        const from = (before[0] ?? []).length;
        for (let col = from; col < from + added; col++)
          if (look !== 0) file.main.setStyle(1, col, look);
        setWidths(
          file.main,
          new Map(
            ops.DATE_COLUMNS.flatMap((name) => {
              const col = columns[name];
              return col === undefined || col < from
                ? []
                : [[col, DATE_WIDTH] as const];
            }),
          ),
        );
      }
      ensureTabs(file);
    });
  }

  ensureFormatting(): Promise<void> {
    return this.withFile((file) => {
      ops.ensureFormatting(file.document()); // SchemaInvalid without a Status column
      ensureFormatting(file);
    });
  }

  setStatusMode(mode: StatusMode): Promise<void> {
    return this.withFile((file) => {
      const next = ops.setStatusMode(file.document(), mode);
      ensureTab(file, "settings", next.tables.settings);
      if (mode === "single") ensureTabs(file); // the dropdown needs the Statuses tab
      const status = statusDropdown(file);
      if (mode === "history") status?.remove();
      else if (status?.exists() === false) status.add();
    });
  }

  addLabels(defs: LabelDef[]): Promise<void> {
    return this.withFile((file) => {
      const next = ops.addLabels(file.document(), defs);
      ensureTab(file, "statuses", next.tables.statuses);
      repairDropdowns(file);
    });
  }

  setSetting(key: SettingKey, value: string): Promise<void> {
    return this.withFile((file) => {
      const next = ops.setSetting(file.document(), key, value); // SchemaInvalid
      ensureTab(file, "settings", next.tables.settings);
    });
  }
}
