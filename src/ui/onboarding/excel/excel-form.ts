/** The starting values of the Excel create form: history mode, and the default name of the month (excel PRD §4.3). */
import { trackerTitle } from "@/tracker/title";
import type { StatusMode } from "@/tracker/types";

export const initialExcelForm = (): {
  statusMode: StatusMode;
  name: string;
} => ({
  statusMode: "history",
  name: trackerTitle(new Date()),
});
