// Pure data: imported by UI pages, the worker and wxt.config.ts. Imports nothing from ./registry or a site folder.
export type SiteSettingKey = "linkedinPages";

export interface SiteEntry {
  id: string;
  name: string;
  origins: readonly string[];
  setting: SiteSettingKey;
  script: string;
  css: readonly string[];
  blurb: string;
}

export const SITES: readonly SiteEntry[] = [
  {
    id: "linkedin",
    name: "LinkedIn",
    origins: ["https://www.linkedin.com/*"],
    setting: "linkedinPages",
    script: "content-scripts/linkedin.js",
    css: ["content-scripts/linkedin.css"],
    blurb:
      "Dims jobs from your tracker, labels them with their status, sorts results newest first, highlights fresh posts and adds 2 and 3 days to the date filter.",
  },
];

export function siteById(id: string): SiteEntry | null {
  return SITES.find((s) => s.id === id) ?? null;
}

/** "A", "A and B", "A, B and C". */
export function siteNames(sites: readonly SiteEntry[] = SITES): string {
  const names = sites.map((s) => s.name);
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export const scriptId = (s: SiteEntry): string => `site:${s.id}`;
