/** Writes of an immediate backend: saved at once or failed, never queued (excel LLD §8). */
import { browser } from "wxt/browser";
import { isFileError, toErrorInfo, type TrackerErrorInfo } from "@/errors";
import { fileProblem, NO_COLUMNS } from "@/backends/excel/file";
import { runOp, type WriteOp } from "@/backends/types";
import { configKey } from "./backend-config";
import {
  NOT_CONFIGURED,
  SWITCHED,
  type WriteOutcome,
} from "./contract/outcomes";
import { toFailedWrite } from "./published";
import type { ServiceStores } from "./stores";
import type { BackendHandle } from "./types";

/** What a write needs from the service; every call runs on its chain. */
export interface ImmediateContext {
  stores: ServiceStores;
  now(): number;
  handle(): Promise<BackendHandle | null>;
  loadNow(handle: BackendHandle): Promise<unknown>;
  /** Stores the last copy as stale with `error`, without reading the file. */
  publishFailure(
    handle: BackendHandle,
    error: TrackerErrorInfo,
    stamp: string | undefined,
  ): Promise<void>;
  publishNow(): Promise<void>;
}

/** A failed load of an immediate backend as the pages are told it. */
export function loadError(
  handle: BackendHandle,
  err: unknown,
): TrackerErrorInfo {
  const info = toErrorInfo(err);
  return handle.immediate && info.code === "SchemaInvalid"
    ? toErrorInfo(fileProblem(handle.source?.name ?? "", NO_COLUMNS))
    : info;
}

/** Whether the page that made a call has closed; false when the browser cannot tell. */
async function documentGone(documentId: string): Promise<boolean> {
  try {
    const contexts = await browser.runtime.getContexts({
      documentIds: [documentId],
    });
    return contexts.length === 0;
  } catch {
    return false;
  }
}

export async function writeNow(
  ctx: ImmediateContext,
  op: WriteOp,
  target: string | undefined,
  documentId: string | undefined,
): Promise<WriteOutcome> {
  const handle = await ctx.handle();
  if (handle === null) return { status: "failed", error: NOT_CONFIGURED };
  if (configKey(await ctx.stores.config.read()) !== target)
    return { status: "failed", error: SWITCHED };
  // Before the write: a change that lands during a failing one is still seen.
  const stamp = await handle.backend.probe?.();
  const before = await ctx.stores.snapshot.read();
  try {
    const result = await runOp(handle.backend, op);
    await ctx.loadNow(handle);
    return { status: "done", result: result ?? null };
  } catch (err) {
    const error = toErrorInfo(err);
    if (isFileError(error)) await ctx.publishFailure(handle, error, stamp);
    else await ctx.loadNow(handle);
    // Nobody is left to tell: the board shows it (board HLD §8.4).
    if (documentId !== undefined && (await documentGone(documentId))) {
      const entry = {
        id: crypto.randomUUID(),
        op,
        attempts: 0,
        createdAt: ctx.now(),
      };
      const failed = toFailedWrite(entry, error, before, ctx.now());
      if (failed) {
        await ctx.stores.failed.append(failed);
        await ctx.publishNow();
      }
    }
    return { status: "failed", error };
  }
}
