import { isFileError } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";

/**
 * add-page HLD §4.3: the one test the popup and the settings sections use to
 * show or hide write controls. A tracker file that could not be read or saved is
 * read-only until a load succeeds (excel PRD §3).
 */
export function canWrite(s: TrackerSnapshot | null): boolean {
  return (
    s !== null &&
    s.backend !== null &&
    !s.readOnly &&
    !isFileError(s.error?.code)
  );
}
