import type { TrackerErrorCode } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";

/** The snapshot of an Excel tracker; `problem` makes it the last good copy (from 14:05) with that error. */
export function excelSnapshot(
  problem?: [TrackerErrorCode, string?],
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot {
  return {
    backend: "excel",
    source: { id: "f1", name: "Jobs.xlsx" },
    schema: null,
    rows: [],
    unknownLabels: [],
    loadedAt: new Date(2026, 11, 24, 14, 5).getTime(),
    stale: problem !== undefined,
    pendingWrites: 0,
    readOnly: false,
    ...(problem && { error: { code: problem[0], message: problem[1] ?? "" } }),
    ...over,
  };
}
