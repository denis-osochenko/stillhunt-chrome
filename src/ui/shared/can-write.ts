import type { TrackerSnapshot } from "@/service/contract/snapshot";

/**
 * add-page HLD §4.3: the one test the popup and the settings sections use to
 * show or hide write controls. An Excel tracker is read-only while its file
 * can't be used (Excel PRD §7).
 */
export function canWrite(s: TrackerSnapshot | null): boolean {
  if (s === null || s.backend === null || s.readOnly) return false;
  return s.backend !== "excel" || s.error === undefined;
}
