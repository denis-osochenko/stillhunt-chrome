import { TrackerError } from "../../src/errors";
import type { BackendFactory, BackendHandle } from "../../src/service/types";

/** A factory that always yields `handle` (null: nothing configured). */
export function fixedFactory(
  handle: BackendHandle | null,
  opts: { canEdit?: boolean | (() => Promise<boolean>) } = {},
): BackendFactory {
  const { canEdit = true } = opts;
  return {
    current: async () => handle,
    forConfig: () => {
      throw new TrackerError("NotConfigured");
    },
    create: () => Promise.reject(new TrackerError("NotConfigured")),
    moveToFolder: () => Promise.resolve(),
    inspect: () => Promise.reject(new TrackerError("NotConfigured")),
    canEdit: () =>
      typeof canEdit === "function" ? canEdit() : Promise.resolve(canEdit),
    invalidate: () => {},
  };
}
