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
/** One row of the My details tab (my-details HLD §3). */
export interface Detail {
  name: string;
  value: string; // "" = not filled in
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
/** Values keyed by header text (standard names or user headers); dates are LocalDate strings (board HLD §8.3). */
export type CellValues = Record<string, string>;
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
  /** Raw trimmed Settings-tab values; a key is absent when its row is missing (board HLD §9.1). */
  settings?: {
    defaultStatus?: string;
    freshHours?: string;
    boardColumns?: string;
    staleDays?: string;
    linkedinPages?: string;
  };
  /** The My details tab in row order; absent while the tab is missing or blank (my-details HLD §3). */
  details?: Detail[];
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
  /** Header names of the cells holding a formula (board HLD §8.3); absent when none. */
  formulas?: string[];
  /** Header names of user cells holding a number, date or boolean in the sheet; `extra` has their display text (board HLD §8.3); absent when none. */
  typed?: string[];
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
