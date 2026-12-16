import type { SiteAdapter } from "./types";
import { linkedinAdapter } from "./linkedin/adapter";

export const ADAPTERS: readonly SiteAdapter[] = [linkedinAdapter];

function hostMatches(pattern: string, hostname: string): boolean {
  if (pattern.startsWith("*.")) return hostname.endsWith(pattern.slice(1));
  return hostname === pattern;
}

export function adapterFor(location: {
  hostname: string;
  href?: string;
}): SiteAdapter | null {
  return (
    ADAPTERS.find((a) =>
      a.hostPatterns.some((p) => hostMatches(p, location.hostname)),
    ) ?? null
  );
}
