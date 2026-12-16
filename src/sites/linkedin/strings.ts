// Every LinkedIn-specific string lives here (and selectors in selectors.ts).
export const POSTED = /^(Posted|Reposted) /;
export const VERIFIED_SUFFIX = / \(Verified job\)$/;
export const VIEWED = "Viewed";
export const SAVED = "Saved";
// "Applied", "Applied 2 days ago", "Applied on company website" — not "Applied Scientist".
export const APPLIED = /^Applied(\s+\d+\s+\w+\s+ago|\s+on\s.+)?$/;
export const JOB_URL_PREFIX = "https://www.linkedin.com/jobs/view/";
