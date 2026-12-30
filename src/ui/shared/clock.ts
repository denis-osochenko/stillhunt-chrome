const pad = (n: number): string => String(n).padStart(2, "0");

/** Local `HH:MM` of a load time; "" when unknown. */
export function clock(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "";
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
