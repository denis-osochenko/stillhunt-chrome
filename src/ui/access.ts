import type { TrackerSnapshot } from "../service/snapshot";

/**
 * add-page HLD §4.3: the one test the popup, the settings sections and the
 * onboarding done step use to show or hide write controls.
 */
export function canWrite(s: TrackerSnapshot | null): boolean {
  return s !== null && s.backend !== null && !s.readOnly;
}
