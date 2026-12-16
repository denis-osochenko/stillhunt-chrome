const UNIT_MINUTES: Record<string, number> = {
  second: 0,
  minute: 1,
  hour: 60,
  day: 1440,
  week: 10080,
  month: 43200,
  year: 525600,
};

/** "Posted 23 minutes ago" / "Reposted 3 hours ago" / "1 day ago" → minutes; unknown → null. */
export function parseAgeMinutes(text: unknown): number | null {
  const s = String(text || "")
    .trim()
    .replace(/^(re)?posted\s+/i, "");
  if (/^(just now|moments ago)$/i.test(s)) return 0;
  const m = /^(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago$/i.exec(
    s,
  );
  if (!m) return null;
  const unit = UNIT_MINUTES[(m[2] as string).toLowerCase()];
  return unit === undefined ? null : Number(m[1]) * unit;
}
