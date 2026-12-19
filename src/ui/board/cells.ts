/** The text of a row's cell by header (board HLD §8.3), as the backend compares it for `expected`. */
import { fold } from "../../tracker/keys";
import { formatChain } from "../../tracker/status";
import type { TrackerRow } from "../../tracker/types";

export function cellText(row: TrackerRow, header: string): string {
  switch (fold(header)) {
    case "company":
      return row.company;
    case "title":
      return row.title;
    case "link":
      return row.link ?? "";
    case "status":
      return formatChain(row.status);
    case "added on":
      return row.addedOn ?? "";
    case "updated on":
      return row.updatedOn ?? "";
    case "salary":
      return row.salary ?? "";
    case "notes":
      return row.notes ?? "";
    default:
      return row.extra[header] ?? "";
  }
}
