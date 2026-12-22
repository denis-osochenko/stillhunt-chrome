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

const RESULTS_PATH = /^\/jobs\/search-results\/?$/;
const DAY_SECONDS = 86_400;

/** The results page `href` limited to jobs posted in the last `days`; null on any other page. */
export function searchWithin(href: string, days: number): string | null {
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  if (!isLinkedInHost(u.hostname) || !RESULTS_PATH.test(u.pathname))
    return null;
  // The open job and the page number belong to the old result list.
  u.searchParams.delete("currentJobId");
  u.searchParams.delete("start");
  u.searchParams.set("f_TPR", `r${days * DAY_SECONDS}`);
  return u.href;
}
