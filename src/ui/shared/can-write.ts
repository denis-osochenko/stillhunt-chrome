import type { TrackerSnapshot } from "@/service/contract/snapshot";

/**
 * add-page HLD §4.3, excel LLD §9: the one test the pages use to show or hide
 * write controls. An Excel tracker with any error cannot be written.
 */
export function canWrite(s: TrackerSnapshot | null): boolean {
  return (
    s !== null &&
    s.backend !== null &&
    !s.readOnly &&
    !(s.backend === "excel" && s.error !== undefined)
  );
}
