/** Drops `?onboarding=1` from the address, so a reload after set-up shows settings. */
export function clearOnboardingFlag(
  loc: Pick<Location, "href">,
  hist: Pick<History, "replaceState" | "state">,
): void {
  const url = new URL(loc.href);
  if (!url.searchParams.has("onboarding")) return;
  url.searchParams.delete("onboarding");
  hist.replaceState(hist.state, "", url);
}
