import {
  isFileError,
  toErrorInfo,
  type TrackerErrorCode,
  type TrackerErrorInfo,
} from "@/errors";
import { runOp, type WriteOp } from "@/backends/types";
import { configKey } from "./backend-config";
import {
  NOT_CONFIGURED,
  SWITCHED,
  type WriteOutcome,
} from "./contract/outcomes";
import { formatQuietly } from "./drain";
import type { BackendHandle } from "./types";

/** What a direct write needs from the service. */
export interface DirectWriteCore {
  handle(): Promise<BackendHandle | null>;
  loadNow(handle: BackendHandle): Promise<unknown>;
  /** Stores the copy on screen as read-only with the file's error. */
  fileFailed(handle: BackendHandle, error: TrackerErrorInfo): Promise<unknown>;
}

/** Refusals whose usual words speak of a sheet. */
const FILE_WORDS: Partial<Record<TrackerErrorCode, string>> = {
  FormulaCell: "This cell holds a formula in the file.",
  TypedCell: "This cell holds a number or a date in the file. Edit it there.",
};

/**
 * excel-storage HLD §6: one change to a tracker file, on the service's chain.
 * It is saved at once or it fails. The copy on screen is read again
 * afterwards, also after a refusal: a conflict shows what the file holds now.
 */
export async function writeDirect(
  op: WriteOp,
  asked: BackendHandle,
  core: DirectWriteCore,
): Promise<WriteOutcome> {
  const handle = await core.handle();
  if (handle === null) return { status: "failed", error: NOT_CONFIGURED };
  if (configKey(handle.config) !== configKey(asked.config))
    return { status: "failed", error: SWITCHED };
  let outcome: WriteOutcome;
  try {
    const result = await runOp(handle.backend, op);
    if (op.type === "addLabels") await formatQuietly(handle); // new labels need colour rules
    outcome = { status: "done", result: result ?? null };
  } catch (e) {
    const error = toErrorInfo(e);
    if (isFileError(error)) {
      await core.fileFailed(handle, error);
      return { status: "failed", error };
    }
    const message = FILE_WORDS[error.code] ?? error.message;
    outcome = { status: "failed", error: { ...error, message } };
  }
  await core.loadNow(handle);
  return outcome;
}
