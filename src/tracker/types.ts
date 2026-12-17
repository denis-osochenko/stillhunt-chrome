export type StatusMode = "single" | "history";
export type LocalDate = string; // 'YYYY-MM-DD'
export interface CategoryDef {
  name: string;
  color: string | null; // #RRGGBB or null (not coloured)
  meaning: string;
}
export interface LabelDef {
  label: string;
  category: string; // a CategoryDef name; "" = none
}
export type StandardColumn =
  | "Company"
  | "Title"
  | "Link"
  | "Status"
  | "Added on"
  | "Updated on"
  | "Salary"
  | "Notes";
/** Values keyed by standard column name; dates are LocalDate strings. */
export type CellValues = Partial<Record<StandardColumn, string>>;
export interface RowRef {
  key: string;
  rowNumber: number; // 1-based sheet row, header = 1
}
export interface TrackerSchema {
  columns: Partial<Record<StandardColumn, number>>;
  extraHeaders: string[];
  statusMode: StatusMode;
  labels: LabelDef[];
  categories: CategoryDef[];
  /** Raw trimmed Settings-tab values; a key is absent when its row is missing. */
  settings?: { defaultStatus?: string; freshHours?: string };
}
export interface TrackerRow {
  ref: RowRef;
  company: string;
  title: string;
  link?: string;
  status: string[];
  addedOn?: LocalDate;
  updatedOn?: LocalDate;
  salary?: string;
  notes?: string;
  extra: Record<string, string>;
}
export type UndoRecord =
  | { kind: "restore"; previousCell: string }
  | { kind: "removeLast"; label: string };
export interface StatusTransition {
  changed: boolean;
  newCell: string;
  updatedOn: LocalDate;
  undo: UndoRecord;
}
