import { isFileError, toErrorInfo } from "@/errors";
import { runOp, type WriteOp } from "@/backends/types";
import { configKey } from "./backend-config";
import {
  NOT_CONFIGURED,
  SWITCHED,
  type WriteOutcome,
} from "./contract/outcomes";
import type { TrackerSnapshot } from "./contract/snapshot";
import { formatQuietly } from "./drain";
import { staleSnapshot } from "./stale-snapshot";
import type { ServiceStores } from "./stores";
import type { BackendHandle } from "./types";

/** What a direct write needs from the service. */
export interface DirectContext {
  stores: ServiceStores;
  handle(): Promise<BackendHandle | null>;
  loadNow(handle: BackendHandle | null): Promise<TrackerSnapshot>;
  store(s: TrackerSnapshot): Promise<TrackerSnapshot>;
}

/**
 * Excel storage HLD §2 E5, E7: one change, saved now or failed; nothing is kept for later. `target` is the tracker
 * it was made for. A failure of the file itself is published as it is: a re-read could succeed and hide the reason.
 */
export async function writeDirect(
  op: WriteOp,
  target: string | undefined,
  ctx: DirectContext,
): Promise<WriteOutcome> {
  const handle = await ctx.handle();
  if (handle === null) return { status: "failed", error: NOT_CONFIGURED };
  if (configKey(handle.config) !== target)
    return { status: "failed", error: SWITCHED };
  let result: unknown;
  try {
    result = await runOp(handle.backend, op);
  } catch (e) {
    const error = toErrorInfo(e);
    if (isFileError(error.code)) {
      const prev = await ctx.stores.snapshot.read();
      const counts = {
        pendingWrites: prev?.pendingWrites ?? 0,
        droppedWrites: prev?.droppedWrites ?? 0,
      };
      await ctx.store(staleSnapshot(handle, prev, true, error, counts));
    } else await ctx.loadNow(handle); // show what the change ran into
    return { status: "failed", error };
  }
  if (op.type === "addLabels") await formatQuietly(handle);
  await ctx.loadNow(handle);
  return { status: "done", result: result ?? null };
}
