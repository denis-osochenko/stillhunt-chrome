// A change to a storage on this computer: applied and saved in one step, or
// failed. Nothing waits in the queue (excel HLD §6).
import { runOp, type WriteOp } from "@/backends/types";
import { isFileError, toErrorInfo, type TrackerErrorInfo } from "@/errors";
import type { WriteOutcome } from "./contract/outcomes";
import type { BackendHandle } from "./types";

export interface DirectCore {
  loadNow(handle: BackendHandle): Promise<unknown>;
  /** Stores the last good copy with this error. */
  publishError(handle: BackendHandle, error: TrackerErrorInfo): Promise<void>;
}

/** Runs on the service's serial chain. */
export async function writeDirect(
  core: DirectCore,
  handle: BackendHandle,
  op: WriteOp,
): Promise<WriteOutcome> {
  let result: unknown;
  try {
    result = await runOp(handle.backend, op);
  } catch (e) {
    const error = toErrorInfo(e);
    // A file problem is not asked about again: a load that works at once would
    // clear the message before anyone reads it (excel HLD §8).
    if (isFileError(error.code)) await core.publishError(handle, error);
    else await core.loadNow(handle);
    return { status: "failed", error };
  }
  // The change is in the file, whatever the load after it says.
  await core.loadNow(handle);
  return { status: "done", result: result ?? null };
}
