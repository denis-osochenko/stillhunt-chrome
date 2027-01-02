import { MAX_FILE_NAME_LENGTH, MAX_NAME_LENGTH } from "@/config";
import type {
  Detail,
  DetailAttempt,
  DetailChange,
  DetailResult,
} from "@/tracker/details";
import type { NewRow } from "@/tracker/rows";
import type { SettingKey } from "@/tracker/settings";
import type {
  CellValues,
  LabelDef,
  LocalDate,
  RowRef,
  StatusMode,
  StandardColumn,
  StatusTransition,
  TrackerRow,
  TrackerSchema,
  UndoRecord,
} from "@/tracker/types";
import type { SIDE_TITLES, SideTab } from "./ops/tabs";

export type { CellValues };

export const BACKEND_TYPES = ["google-sheets", "excel"] as const;
export type BackendType = (typeof BACKEND_TYPES)[number];

/** What the check of a request holds each storage to. */
export const REQUEST_RULES: Record<
  BackendType,
  { nameMax: number; createNeedsFile: boolean }
> = {
  // Google Sheets makes its own file.
  "google-sheets": { nameMax: MAX_NAME_LENGTH, createNeedsFile: false },
  // Excel writes into the file the page picked, whose name the system allows to be long.
  excel: { nameMax: MAX_FILE_NAME_LENGTH, createNeedsFile: true },
};

/** Which tracker file a backend works on: its kind, the file's id and its display name. */
export interface BackendConfig {
  type: BackendType;
  id: string;
  name?: string;
}
/** Values keyed by header text (standard names or user headers); dates are LocalDate strings (board HLD §8.3). */
export type CellChanges = CellValues;

export interface StatusResult {
  ref: RowRef; // the row's actual ref after resolution
  transition: StatusTransition;
  /** any-status HLD §3.1: the row this change added to Statuses. */
  added?: LabelDef;
}

export interface LoadResult {
  schema: TrackerSchema;
  rows: TrackerRow[];
  unknownLabels: string[];
  /** The My details tab; the predefined names without values while it is missing or blank (my-details HLD §5.1). */
  details: Detail[];
  /** Formatting or sort got Forbidden: the service checks whether the sheet is view-only (add-page HLD §4.2). */
  writeRefused?: true;
  /** The backend-specific id of the main tab (board HLD §11); absent when the backend has none. */
  mainTabId?: number;
}

/** What `tracker.inspect` tells the user about a file before it is connected. */
export interface TrackerPreview {
  tab: string;
  isTracker: boolean;
  missingColumns: StandardColumn[];
  missingTabs: (typeof SIDE_TITLES)[SideTab][];
  dataRows: number;
  /** Whether the signed-in user may edit the file (the backend decides). */
  canEdit: boolean;
}

/** What the service needs from one kind of storage; the factory picks the provider by `BackendConfig.type`. */
export interface BackendProvider {
  readonly type: BackendType;
  build(config: BackendConfig, opts?: { readOnly?: boolean }): TrackerBackend;
  /** `fileId`: the file the page picked; required by Excel, unknown to Google Sheets. */
  create(opts: {
    title: string;
    statusMode: StatusMode;
    fileId?: string;
  }): Promise<BackendConfig>;
  inspect(id: string): Promise<TrackerPreview>;
  /** Absent: every tracker is editable. */
  canEdit?(id: string): Promise<boolean>;
  /** Absent: the backend has no folders. */
  moveToFolder?(id: string, folderId: string): Promise<void>;
  /** Whether the file or the access to it differs from the last read or save. Absent: not watched. */
  changed?(id: string): Promise<boolean>;
  /** Whether both ids lead to one and the same file; undefined when this browser cannot compare them. */
  sameFile?(id: string, other: string): Promise<boolean | undefined>;
  /** Moves what this browser holds for `from` to `to`. */
  rekey?(from: string, to: string): Promise<void>;
  /** Drops what this browser holds for every tracker but `id`. */
  keepOnly?(id: string | null): Promise<void>;
}

/** How a detail change survives an answer that gets lost (my-details HLD §6.1). */
export interface DetailOptions {
  /** The attempt of an earlier try of the same change. */
  tried?: DetailAttempt | undefined;
  /** Runs right before the request goes out, and is waited for. */
  sending?: (attempt: DetailAttempt) => Promise<void>;
}

/** HLD §6. Every method fails with a TrackerError. */
export interface TrackerBackend {
  load(): Promise<LoadResult>;
  /**
   * Lands in its sorted place. `newUnder` (here and in `setStatus`): the category to add the status
   * under if the list lacks it, in the same save; "" adds it without one (any-status HLD §3.1).
   */
  insertRow(fields: NewRow, newUnder?: string): Promise<RowRef>;
  setStatus(
    ref: RowRef,
    label: string,
    expected: string[],
    newUnder?: string,
  ): Promise<StatusResult>;
  /** board HLD §8.3: returns the row's ref after the change; a new key when Company or Title changed. */
  updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef>;
  /**
   * board HLD §8.2: undo a saved status move; Conflict unless the chain equals expected.
   * `added`: the status the move added; it goes too while nothing else needs it (any-status HLD §3.3).
   */
  undoStatus(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
    added?: LabelDef,
  ): Promise<RowRef>;
  ensureSchema(): Promise<void>; // add missing columns/tabs; never removes or reorders
  ensureFormatting(): Promise<void>; // replace our validation + color rules only
  setStatusMode(mode: StatusMode): Promise<void>;
  addLabels(defs: LabelDef[]): Promise<void>;
  /** Writes one Settings row (add-page HLD §6); SchemaInvalid on a bad value. */
  setSetting(key: SettingKey, value: string): Promise<void>;
  /** One change to the My details tab, on the row that has the name now (my-details HLD §4). RowNotFound, Duplicate or SchemaInvalid write nothing. */
  changeDetail(
    change: DetailChange,
    opts?: DetailOptions,
  ): Promise<DetailResult>;
}

export type WriteOp =
  | { type: "insertRow"; fields: NewRow; newUnder?: string }
  | {
      type: "setStatus";
      ref: RowRef;
      label: string;
      expected: string[];
      newUnder?: string;
    }
  | {
      type: "updateCells";
      ref: RowRef;
      changes: CellChanges;
      expected: CellValues;
    }
  | {
      type: "undoStatus";
      ref: RowRef;
      undo: UndoRecord;
      updatedOn: LocalDate | "";
      expected: string[];
      added?: LabelDef;
    }
  | { type: "setStatusMode"; mode: StatusMode }
  | { type: "addLabels"; defs: LabelDef[] }
  | { type: "setSetting"; key: SettingKey; value: string }
  | { type: "changeDetail"; change: DetailChange };

export function runOp(
  backend: TrackerBackend,
  op: WriteOp,
  details?: DetailOptions,
): Promise<unknown> {
  switch (op.type) {
    case "insertRow":
      return backend.insertRow(op.fields, op.newUnder);
    case "setStatus":
      return backend.setStatus(op.ref, op.label, op.expected, op.newUnder);
    case "updateCells":
      return backend.updateCells(op.ref, op.changes, op.expected);
    case "undoStatus":
      return backend.undoStatus(
        op.ref,
        op.undo,
        op.updatedOn,
        op.expected,
        op.added,
      );
    case "setStatusMode":
      return backend.setStatusMode(op.mode);
    case "addLabels":
      return backend.addLabels(op.defs);
    case "setSetting":
      return backend.setSetting(op.key, op.value);
    case "changeDetail":
      return backend.changeDetail(op.change, details);
  }
}
