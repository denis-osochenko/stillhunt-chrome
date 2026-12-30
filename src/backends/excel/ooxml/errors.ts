/** Why a workbook can't be used; the backend turns it into the user's message (excel-storage HLD §5). */
export type WorkbookProblem = "password" | "unreadable" | "content";

export class WorkbookError extends Error {
  readonly problem: WorkbookProblem;
  /** What the file contains, as it reads after "contains"; only for `content`. */
  readonly what: string;

  constructor(problem: WorkbookProblem, detail: string) {
    super(detail);
    this.name = "WorkbookError";
    this.problem = problem;
    this.what = problem === "content" ? detail : "";
  }
}

export const unreadable = (detail: string): WorkbookError =>
  new WorkbookError("unreadable", detail);

/** The file holds something a save could not keep as it is. */
export const cannotKeep = (what: string): WorkbookError =>
  new WorkbookError("content", what);
