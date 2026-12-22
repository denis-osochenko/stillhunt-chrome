// Every LinkedIn-specific string lives here (and selectors in selectors.ts).
export const POSTED = /^(Posted|Reposted) /;
export const VERIFIED_SUFFIX = / \(Verified job\)$/;
export const VIEWED = "Viewed";
export const SAVED = "Saved";
// "Applied", "Applied 2 days ago", "Applied on company website" — not "Applied Scientist".
export const APPLIED = /^Applied(\s+\d+\s+\w+\s+ago|\s+on\s.+)?$/;
export const DAY_LABEL = "Past 24 hours";
/** Date windows added to the filter, in display order; LinkedIn uses the same words when one is active. */
export const WINDOWS = [
  { label: "Past 3 days", days: 3 },
  { label: "Past 2 days", days: 2 },
] as const;
export const JOB_URL_PREFIX = "https://www.linkedin.com/jobs/view/";
