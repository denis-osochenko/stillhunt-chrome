import type { TrackerSnapshot } from "@/service/contract/snapshot";

/**
 * add-page HLD §4.3: the one test the popup and the settings sections use to
 * show or hide write controls.
 */
export function canWrite(s: TrackerSnapshot | null): boolean {
  return s !== null && s.backend !== null && !s.readOnly;
}
