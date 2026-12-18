import type { TrackerSnapshot } from "../../service/snapshot";

/** The link to the tracker sheet; null when it cannot be opened (no sheet, or signed out). */
export function sheetUrl(snapshot: TrackerSnapshot): string | null {
  const authExpired =
    snapshot.error?.code === "AuthExpired" &&
    snapshot.backend === "google-sheets";
  return snapshot.backend === "google-sheets" && snapshot.source && !authExpired
    ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(snapshot.source.id)}/edit`
    : null;
}
