<script lang="ts">
  import { onMount } from "svelte";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import type { SitesRecord } from "@/service/contract/sites";
  import { SITES, siteNames } from "@/sites/catalog";
  import { resolveFreshHours, resolveSiteSetting } from "@/tracker/settings";
  import SiteList from "@/ui/kit/SiteList.svelte";
  import Section from "@/ui/kit/Section.svelte";
  import { canWrite } from "@/ui/shared/can-write";
  import { isFile, trackerWord } from "@/ui/shared/tracker-words";
  import { describeError } from "@/ui/shared/error-text";
  import { getServices } from "@/ui/shared/services";
  import { siteView } from "@/ui/shared/site-state";
  import { describeOutcome } from "./outcome";
  import { createSettingPicker, withCurrent } from "./setting-picker.svelte";

  // Job sites PRD §6, HLD §7: one switch per site, Fresh posts under LinkedIn.
  type Props = { snapshot: TrackerSnapshot };
  let { snapshot }: Props = $props();
  const { rpc, sites } = getServices();

  const PRESETS = [6, 12, 24, 48, 72, 168];
  const hoursText = (n: number) => (n === 168 ? "7 days" : `${n} hours`);

  let granted = $state<Record<string, boolean>>({});
  let record = $state<SitesRecord>({});
  let busy = $state<string | null>(null);
  let message = $state("");

  async function refreshGrants(): Promise<void> {
    const next: Record<string, boolean> = {};
    for (const s of SITES) next[s.id] = await sites.granted(s.id);
    granted = next;
  }

  onMount(() => {
    void refreshGrants();
    void sites.read().then((r) => (record = r));
    const stopGrants = sites.watchGrants(() => void refreshGrants());
    const stopSites = sites.watch((r) => (record = r));
    return () => {
      stopGrants();
      stopSites();
    };
  });

  const writable = $derived(canWrite(snapshot));
  const viewOf = (site: (typeof SITES)[number]) =>
    siteView({
      sheet: resolveSiteSetting(snapshot.schema, site.setting).value,
      granted: granted[site.id] ?? false,
      notHere: record[site.id]?.notHere === true,
      readOnly: !writable,
    });

  const fresh = $derived(resolveFreshHours(snapshot.schema));
  const freshOptions = $derived(withCurrent(PRESETS, fresh.hours));
  const picker = createSettingPicker({
    rpc,
    snapshot: () => snapshot,
    keys: ["freshHours"],
  });
  const freshValue = $derived(picker.picked.freshHours ?? String(fresh.hours));
  const status = $derived(message || picker.message);

  async function onToggle(id: string, next: boolean): Promise<void> {
    // grant() must be the first call: Chrome needs the click's user activation.
    const ok = next ? await sites.grant(id) : true;
    busy = id;
    message = "";
    try {
      if (next && !ok) return;
      if (next) granted = { ...granted, [id]: true };
      const out = await sites.choose(id, next);
      message = describeOutcome(out) ?? "";
      await refreshGrants();
    } catch (e) {
      message = describeError(e).message;
      await refreshGrants();
    } finally {
      busy = null;
    }
  }

  async function allow(id: string): Promise<void> {
    if (await sites.grant(id)) await refreshGrants();
  }
</script>

<Section
  title="Job sites"
  description={`Saved in your ${trackerWord(snapshot)}; Chrome asks for access in each browser.`}
>
  <!-- A choice is saved in the file: without access there is nothing to choose (Excel PRD §7). -->
  <SiteList
    variant="switch"
    noteOpen={true}
    on={granted}
    {busy}
    disabled={isFile(snapshot) && !writable}
    {onToggle}
  >
    {#snippet extra(site)}
      {@const view = viewOf(site)}
      {@const setting = resolveSiteSetting(snapshot.schema, site.setting)}
      {#if view.line === "notAllowed"}
        <p class="line">
          On in your tracker, not allowed in this browser.
          <button type="button" onclick={() => void allow(site.id)}>
            Allow
          </button>
        </p>
      {:else if view.line === "viewOnly" && !isFile(snapshot)}
        <p class="line">
          View-only spreadsheet: your choice applies to this browser only.
        </p>
      {/if}
      {#if setting.invalid !== undefined}
        <p class="line">
          "{setting.invalid}" in the Settings tab is not On or Off; using Off.
        </p>
      {/if}
      {#if site.id === "linkedin" && granted[site.id]}
        {#if writable}
          <div class="field">
            <label for="fresh-hours">Fresh posts</label>
            <select
              id="fresh-hours"
              aria-describedby="fresh-hours-hint"
              disabled={picker.busy}
              value={freshValue}
              onchange={(e) =>
                void picker.save("freshHours", e.currentTarget.value)}
            >
              {#each freshOptions as n (n)}
                <option value={String(n)}>{hoursText(n)}</option>
              {/each}
            </select>
            <span id="fresh-hours-hint" class="muted">
              Posts newer than this stand out on {siteNames()}.
            </span>
          </div>
        {:else}
          <p class="line">Fresh posts: {hoursText(fresh.hours)}</p>
        {/if}
        {#if fresh.invalid !== undefined}
          <p class="line">
            "{fresh.invalid}" in the Settings tab is not a number of hours from
            1 to 168; using 12.
          </p>
        {/if}
      {/if}
    {/snippet}
  </SiteList>
  <p role="status">{status}</p>
</Section>

<style>
  .line {
    margin: var(--sh-space-2) 0 0;
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    margin-top: var(--sh-space-3);
  }
  .field label {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  .field .muted {
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
  }
  p[role="status"] {
    margin: 0;
  }
</style>
