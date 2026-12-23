/** The starting values of the Excel create form: history mode, and the default name of the month (excel PRD §4.3). */
import { MAX_NAME_LENGTH } from "@/config";
import { trackerTitle } from "@/tracker/title";
import type { StatusMode } from "@/tracker/types";

/** The ".xlsx" the flow adds to the typed name. */
export const XLSX_EXTENSION = ".xlsx";

/** The longest name the user can type: the file name limit less the extension (excel PRD §4.3). */
export const TYPED_NAME_MAX = MAX_NAME_LENGTH - XLSX_EXTENSION.length;

export const initialExcelForm = (): {
  statusMode: StatusMode;
  name: string;
} => ({
  statusMode: "history",
  name: trackerTitle(new Date()),
});
