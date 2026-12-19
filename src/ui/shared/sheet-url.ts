import type { TrackerSnapshot } from "@/service/contract/snapshot";

/** The edit URL of one sheet, id encoded; the one place the sheet URL shape lives. */
export const sheetUrlOf = (id: string) =>
  `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;

/** The link to the tracker sheet; null when it cannot be opened (no sheet, or signed out). */
export function sheetUrl(snapshot: TrackerSnapshot): string | null {
  const authExpired =
    snapshot.error?.code === "AuthExpired" &&
    snapshot.backend === "google-sheets";
  return snapshot.backend === "google-sheets" && snapshot.source && !authExpired
    ? sheetUrlOf(snapshot.source.id)
    : null;
}

/** board HLD §11: the sheet at one row (`#gid=<mainTabId>&range=<n>:<n>`); the plain sheet link without mainTabId or for a card not yet inserted (row 0). */
export function rowUrl(s: TrackerSnapshot, rowNumber: number): string | null {
  const base = sheetUrl(s);
  if (base === null || s.mainTabId === undefined || rowNumber < 1) return base;
  return `${base}#gid=${s.mainTabId}&range=${rowNumber}:${rowNumber}`;
}
