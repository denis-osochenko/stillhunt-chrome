import type { CellEdit, TrackerDocument } from "../ops/table-ops";
import type { SideTab } from "../ops/tabs";
import type { Cell, TrackerTables } from "@/tracker/parse";

/** The file handles kept in this browser, by tracker id (excel LLD §3.1). */
export interface ExcelFiles {
  get(id: string): Promise<FileSystemFileHandle | null>;
  move(from: string, to: string): Promise<void>;
  keepOnly(id: string | null): Promise<void>;
}

/** A workbook read as a tracker. */
export interface TrackerState {
  doc: TrackerDocument;
  /** Name of the main tab. */
  main: string;
  /** Names of the side tabs the workbook has. */
  tabs: Partial<Record<SideTab, string>>;
  /** The last job row of the main tab; 1 without jobs. */
  last: number;
}

/** What tracker-format.ts finds out of place (excel LLD §4.5). */
export interface FormatPlan {
  /** Our colour rules, replacing those in the file. */
  rules?: { ref: string; list: { formula: string; color: string }[] };
  /** Our Status dropdown: put on the column, or taken away. */
  statusDropdown?: { column: number; on: boolean };
  categoryDropdown?: true;
}

export interface WorkbookChange {
  /** Main tab cells, rows as before the change. */
  edits: CellEdit[];
  insert?: { cells: Cell[]; dates: number[] };
  /** From sortDocument, after the insert. */
  order?: number[] | null;
  /** Side tabs and the header row, written by difference. */
  tables?: Partial<TrackerTables>;
  format?: FormatPlan;
}
