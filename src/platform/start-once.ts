/**
 * Starts the page once per tab and stops it when the site's access is turned off.
 * The siteOn functions are injected: this module must stay free of the service layer.
 */
export interface StartDeps {
  /** Wires the page and returns its handle. */
  start: () => { dispose(): void };
  siteId: string;
  readSiteOn: () => Promise<Record<string, boolean>>;
  watchSiteOn: (cb: (r: Record<string, boolean>) => void) => () => void;
  /** Per-tab marker so the script never starts twice in one tab. */
  flagHolder: { __shPage?: boolean };
}

export async function startOnce(d: StartDeps): Promise<void> {
  if (d.flagHolder.__shPage) return;
  d.flagHolder.__shPage = true;
  const siteOn = await d.readSiteOn();
  // An absent key means keep running; only an explicit false stops the page.
  if (siteOn[d.siteId] === false) {
    d.flagHolder.__shPage = false;
    return;
  }
  const page = d.start();
  const stop = d.watchSiteOn((r) => {
    if (r[d.siteId] === false) {
      page.dispose();
      stop();
      // Turned on again later: the next injection into this tab starts afresh.
      d.flagHolder.__shPage = false;
    }
  });
}
