import type { NewRow } from "../tracker/rows";
import type { SettingKey } from "../tracker/settings";
import type {
  CellValues,
  LabelDef,
  RowRef,
  StatusMode,
  StandardColumn,
  StatusTransition,
  TrackerRow,
  TrackerSchema,
} from "../tracker/types";

export type { CellValues };
/** Values keyed by standard column name; dates are LocalDate strings. */
export type CellChanges = CellValues;

export interface StatusResult {
  ref: RowRef; // the row's actual ref after resolution
  transition: StatusTransition;
}

export interface LoadResult {
  schema: TrackerSchema;
  rows: TrackerRow[];
  unknownLabels: string[];
  /** Formatting or sort got Forbidden: the service checks whether the sheet is view-only (add-page HLD §4.2). */
  cosmeticRefused?: true;
}

/** What `tracker.inspect` tells the user about a file before it is connected. */
export interface TrackerPreview {
  tab: string;
  isTracker: boolean;
  missingColumns: StandardColumn[];
  missingTabs: ("Statuses" | "Categories" | "Settings")[];
  dataRows: number;
  /** Whether the signed-in user may edit the file (Drive capabilities). */
  canEdit: boolean;
}

/** HLD §6. Every method fails with a TrackerError. */
export interface TrackerBackend {
  load(): Promise<LoadResult>;
  insertRow(fields: NewRow): Promise<RowRef>; // lands in its sorted place
  setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
  ): Promise<StatusResult>;
  updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<void>;
  ensureSchema(): Promise<void>; // add missing columns/tabs; never removes or reorders
  ensureFormatting(): Promise<void>; // replace our validation + color rules only
  setStatusMode(mode: StatusMode): Promise<void>;
  addLabels(defs: LabelDef[]): Promise<void>;
  /** Writes one Settings row (add-page HLD §6); SchemaInvalid on a bad value. */
  setSetting(key: SettingKey, value: string): Promise<void>;
}

export type WriteOp =
  | { type: "insertRow"; fields: NewRow }
  | { type: "setStatus"; ref: RowRef; label: string; expected: string[] }
  | {
      type: "updateCells";
      ref: RowRef;
      changes: CellChanges;
      expected: CellValues;
    }
  | { type: "setStatusMode"; mode: StatusMode }
  | { type: "addLabels"; defs: LabelDef[] }
  | { type: "setSetting"; key: SettingKey; value: string };

export function runOp(backend: TrackerBackend, op: WriteOp): Promise<unknown> {
  switch (op.type) {
    case "insertRow":
      return backend.insertRow(op.fields);
    case "setStatus":
      return backend.setStatus(op.ref, op.label, op.expected);
    case "updateCells":
      return backend.updateCells(op.ref, op.changes, op.expected);
    case "setStatusMode":
      return backend.setStatusMode(op.mode);
    case "addLabels":
      return backend.addLabels(op.defs);
    case "setSetting":
      return backend.setSetting(op.key, op.value);
  }
}
