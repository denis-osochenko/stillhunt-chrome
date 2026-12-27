import type { DetailChange, RemovedDetail } from "@/tracker/details";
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

export type { CellValues };

export const BACKEND_TYPES = ["google-sheets"] as const;
export type BackendType = (typeof BACKEND_TYPES)[number];
export const DEFAULT_BACKEND: BackendType = "google-sheets";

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
}

export interface LoadResult {
  schema: TrackerSchema;
  rows: TrackerRow[];
  unknownLabels: string[];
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
  missingTabs: ("Statuses" | "Categories" | "Settings")[];
  dataRows: number;
  /** Whether the signed-in user may edit the file (the backend decides). */
  canEdit: boolean;
}

/** What the service needs from one kind of storage; the factory picks the provider by `BackendConfig.type`. */
export interface BackendProvider {
  readonly type: BackendType;
  build(config: BackendConfig, opts?: { readOnly?: boolean }): TrackerBackend;
  create(opts: {
    title: string;
    statusMode: StatusMode;
  }): Promise<BackendConfig>;
  inspect(id: string): Promise<TrackerPreview>;
  /** Absent: every tracker is editable. */
  canEdit?(id: string): Promise<boolean>;
  /** Absent: the backend has no folders. */
  moveToFolder?(id: string, folderId: string): Promise<void>;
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
  /** board HLD §8.3: returns the row's ref after the change; a new key when Company or Title changed. */
  updateCells(
    ref: RowRef,
    changes: CellChanges,
    expected: CellValues,
  ): Promise<RowRef>;
  /** board HLD §8.2: undo a saved status move; Conflict unless the chain equals expected. */
  undoStatus(
    ref: RowRef,
    undo: UndoRecord,
    updatedOn: LocalDate | "",
    expected: string[],
  ): Promise<RowRef>;
  ensureSchema(): Promise<void>; // add missing columns/tabs; never removes or reorders
  ensureFormatting(): Promise<void>; // replace our validation + color rules only
  setStatusMode(mode: StatusMode): Promise<void>;
  addLabels(defs: LabelDef[]): Promise<void>;
  /** Writes one Settings row (add-page HLD §6); SchemaInvalid on a bad value. */
  setSetting(key: SettingKey, value: string): Promise<void>;
  /**
   * One change of the My details tab (my-details HLD §4), addressed by name:
   * RowNotFound when no row has it. A missing or blank tab is created with the
   * change. Resolves with what a removal took out, null for the other changes.
   * `sending` runs before a removal or a restore is sent, with the change to
   * use when no answer comes: that one writes nothing if this one was written.
   */
  changeDetail(
    change: DetailChange,
    sending?: (retry: DetailChange) => Promise<void>,
  ): Promise<RemovedDetail | null>;
}

/** A detail change on its way (my-details HLD §5). */
export interface DetailWrite {
  change: DetailChange;
  /** Names this change, for the ones that need it. */
  ref?: string;
  /** The `ref` of the change this one builds on: it is not written when that one is refused. */
  needs?: string;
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
  | {
      type: "undoStatus";
      ref: RowRef;
      undo: UndoRecord;
      updatedOn: LocalDate | "";
      expected: string[];
    }
  | { type: "setStatusMode"; mode: StatusMode }
  | { type: "addLabels"; defs: LabelDef[] }
  | { type: "setSetting"; key: SettingKey; value: string }
  | ({ type: "changeDetail" } & DetailWrite);

/** `sending`: see `changeDetail`; it gets the op to run when no answer comes. */
export function runOp(
  backend: TrackerBackend,
  op: WriteOp,
  sending?: (retry: WriteOp) => Promise<void>,
): Promise<unknown> {
  switch (op.type) {
    case "insertRow":
      return backend.insertRow(op.fields);
    case "setStatus":
      return backend.setStatus(op.ref, op.label, op.expected);
    case "updateCells":
      return backend.updateCells(op.ref, op.changes, op.expected);
    case "undoStatus":
      return backend.undoStatus(op.ref, op.undo, op.updatedOn, op.expected);
    case "setStatusMode":
      return backend.setStatusMode(op.mode);
    case "addLabels":
      return backend.addLabels(op.defs);
    case "setSetting":
      return backend.setSetting(op.key, op.value);
    case "changeDetail":
      return backend.changeDetail(op.change, async (change) =>
        sending?.({ ...op, change }),
      );
  }
}
