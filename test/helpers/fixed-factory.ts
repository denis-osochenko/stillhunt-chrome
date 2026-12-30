import { TrackerError } from "@/errors";
import type { BackendFactory, BackendHandle } from "@/service/types";

/** A factory that always yields `handle` (null: nothing configured). */
export function fixedFactory(
  handle: BackendHandle | null,
  opts: { canEdit?: boolean | (() => Promise<boolean>) } = {},
): BackendFactory {
  const { canEdit = true } = opts;
  return {
    current: async () => handle,
    forConfig: () => {
      if (handle === null) throw new TrackerError("NotConfigured");
      return handle;
    },
    create: () => Promise.reject(new TrackerError("NotConfigured")),
    moveToFolder: () => Promise.resolve(),
    inspect: () => Promise.reject(new TrackerError("NotConfigured")),
    canEdit: () =>
      typeof canEdit === "function" ? canEdit() : Promise.resolve(canEdit),
    watched: () => false,
    changed: () => Promise.resolve(false),
    sameFile: () => Promise.resolve(undefined),
    rekey: () => Promise.resolve(),
    keepOnly: () => Promise.resolve(),
    invalidate: () => {},
  };
}
