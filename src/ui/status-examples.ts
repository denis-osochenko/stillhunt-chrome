import type { StatusMode } from "../tracker/types";

/** What the Status cell of one job looks like in each mode (HLD §9), shown under the mode choice. */
export const STATUS_EXAMPLES: Record<StatusMode, string> = {
  single: "Status: Tech interview",
  history: "Status: Applied, Recruiter screen, Tech interview",
};
