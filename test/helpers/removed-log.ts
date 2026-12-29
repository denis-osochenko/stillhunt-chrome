import type { RemovedLog } from "@/backends/types";
import type { RemovedDetail } from "@/tracker/details";

/** A `RemovedLog` in memory. */
export function memoryRemovedLog(): RemovedLog {
  const rows = new Map<string, RemovedDetail>();
  return {
    get: async (id) => rows.get(id),
    keep: async (id, row) => void rows.set(id, row),
  };
}
