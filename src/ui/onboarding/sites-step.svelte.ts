/** The onboarding "job sites" step: per-site toggles backed by the optional host permission. */
import { SITES } from "@/sites/catalog";
import type { SiteServices } from "@/ui/shared/site-access";

export function createSitesStep(sites: SiteServices) {
  // Which job sites are turned on, and the one being toggled right now.
  const on = $state<Record<string, boolean>>({});
  let busy = $state<string | null>(null);

  /** Each box starts from the permission the browser already holds. */
  async function load(): Promise<void> {
    await Promise.all(
      SITES.map(async (site) => {
        try {
          on[site.id] = await sites.granted(site.id);
        } catch {
          on[site.id] = false;
        }
      }),
    );
  }

  /** Not async before grant(): the click's user activation must reach permissions.request. */
  function toggle(siteId: string, next: boolean): Promise<void> {
    if (busy !== null) return Promise.resolve();
    const asked = next ? sites.grant(siteId) : Promise.resolve(true);
    busy = siteId;
    on[siteId] = next; // the box already shows the click
    return (async () => {
      try {
        if (!(await asked)) {
          on[siteId] = false; // refused: nothing written, no error
          return;
        }
        await sites.choose(siteId, next);
      } catch {
        on[siteId] = !next;
      } finally {
        busy = null;
      }
    })();
  }

  return {
    on,
    get busy() {
      return busy;
    },
    /** Names of the job sites turned on, for the done step. */
    get names() {
      return SITES.filter((s) => on[s.id]).map((s) => s.name);
    },
    load,
    toggle,
  };
}
