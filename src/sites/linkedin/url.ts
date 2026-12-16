import { JOB_URL_PREFIX } from "./strings";

/** linkedin.com and any `<sub>.linkedin.com`; look-alikes (evil-linkedin.com, linkedin.com.evil.io) fail. */
function isLinkedInHost(host: string): boolean {
  return host === "linkedin.com" || host.endsWith(".linkedin.com");
}

/** Canonical `https://www.linkedin.com/jobs/view/<id>/` for a LinkedIn job URL, else null. */
export function canonicalUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!isLinkedInHost(u.hostname)) return null;
  const view = /^\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/.exec(u.pathname);
  const id =
    view?.[1] ?? /^\d+$/.exec(u.searchParams.get("currentJobId") ?? "")?.[0];
  return id ? `${JOB_URL_PREFIX}${id}/` : null;
}
