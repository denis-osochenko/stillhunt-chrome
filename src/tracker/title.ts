/** Default name of a new tracker: "Job tracker YYYY-MM" (local month), so name order = date order. */
export function trackerTitle(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `Job tracker ${date.getFullYear()}-${month}`;
}
