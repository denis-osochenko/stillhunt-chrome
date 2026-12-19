import { formatDay } from "../../tracker/dates";

/** 'YYYY-MM-DD' → 'd MMM'; anything else unchanged. */
export function formatDate(date: string): string {
  return formatDay(date);
}
