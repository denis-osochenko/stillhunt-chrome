<!-- The Settings view body (board HLD §5.1); the page shell in src/ui/app/App.svelte owns loading and routing. -->
<script lang="ts">
  import { onMount, tick } from "svelte";
  import { PRODUCT_NAME } from "@/config";
  import type { AppSection } from "@/platform/app-page";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import AppHeader from "@/ui/app/AppHeader.svelte";
  import Notice from "@/ui/kit/Notice.svelte";
  import { getServices } from "@/ui/shared/services";
  import { goTo } from "@/ui/shared/app-view";
  import AccountSection from "./sections/AccountSection.svelte";
  import { sheetUrl } from "@/ui/shared/sheet-url";
  import AppearanceSection from "./sections/AppearanceSection.svelte";
  import BoardSection from "./sections/BoardSection.svelte";
  import PreferencesSection from "./sections/PreferencesSection.svelte";
  import JobSitesSection from "./sections/JobSitesSection.svelte";
  import LabelsSection from "./sections/LabelsSection.svelte";
  import StatusModeSection from "./sections/StatusModeSection.svelte";
  import StorageSection from "./sections/StorageSection.svelte";
  import AboutFooter from "./AboutFooter.svelte";
  import DetailsSection from "./details/DetailsSection.svelte";

  type Props = {
    snapshot: TrackerSnapshot;
    /** Sites with a recent "layout changed" health report: name and formatted date. */
    layoutChanged: { site: string; on: string }[];
    onSwitch: () => void;
    onDisconnected: (s: TrackerSnapshot) => void;
  };
  let { snapshot, layoutChanged, onSwitch, onDisconnected }: Props = $props();
  const { about, sections } = getServices();

  // my-details HLD §6: the sections another page can ask for, by the id of their heading.
  const SECTION_HEADINGS: Record<AppSection, string> = {
    details: "section-my-details",
  };
  /** Shows the section that was asked for: its heading just below the bar, with keyboard focus on it. */
  async function showAsked(): Promise<void> {
    const section = await sections.take().catch(() => null);
    if (section === null) return;
    await tick();
    const heading = document.getElementById(SECTION_HEADINGS[section]);
    heading?.scrollIntoView({ block: "start", behavior: "instant" });
    heading?.focus({ preventScroll: true });
  }
  onMount(() => {
    void showAsked();
    // The page was open already: the request arrives while it is on screen.
    return sections.subscribe(() => void showAsked());
  });

  // Reconnect, Refresh, Discard or Sign in is running in the Tracker section.
  let trackerWorking = $state(false);
  const sheet = $derived(sheetUrl(snapshot));
  const toBoard = () => goTo("board");
</script>

<!-- The bar stays on screen while the settings scroll under it. -->
<div class="sticky-bar">
  <AppHeader>
    {#snippet subtitle()}Settings{/snippet}
    {#snippet actions()}
      {#if sheet}
        <a
          class="bar-inset open-sheet"
          href={sheet}
          target="_blank"
          rel="noreferrer"
        >
          Open sheet
        </a>
      {/if}
      <button class="bar-solid" onclick={toBoard}> ← Board </button>
    {/snippet}
  </AppHeader>
</div>
<main class="column">
  {#each layoutChanged as { site, on } (site)}
    <div class="banner">
      <Notice title="{site} page layout changed">
        <p>
          {site} changed its page layout on {on}. Dimming may not work until {PRODUCT_NAME}
          is updated.
          <a href={about.issuesUrl} target="_blank" rel="noreferrer">
            Report a problem
          </a>
        </p>
      </Notice>
    </div>
  {/each}
  <StorageSection
    {snapshot}
    {onSwitch}
    bind:working={trackerWorking}
    onClose={toBoard}
  />
  <!-- board HLD §9.2: Appearance goes right after Tracker. -->
  <AppearanceSection />
  <!-- my-details HLD §6: My details goes right after Appearance, before Statuses. -->
  <DetailsSection {snapshot} headingId={SECTION_HEADINGS.details} />
  <LabelsSection {snapshot} />
  <StatusModeSection {snapshot} />
  <PreferencesSection {snapshot} />
  <JobSitesSection {snapshot} />
  <!-- board HLD §9.2: Board goes right after Adding jobs. -->
  <BoardSection {snapshot} />
  <AccountSection {snapshot} disabled={trackerWorking} {onDisconnected} />
</main>
<AboutFooter />

<style>
  .sticky-bar {
    position: sticky;
    top: 0;
    z-index: var(--sh-z-raised);
  }
  .column {
    max-width: var(--sh-page-w);
    margin: 0 auto;
    padding: var(--sh-space-4) var(--sh-space-5) var(--sh-space-7);
  }
  .banner {
    margin-top: var(--sh-space-4);
  }
  .banner :global(p:not(.title)) {
    margin: var(--sh-space-1) 0 0;
  }
  /* A link dressed as a bar-inset button. */
  .open-sheet {
    display: inline-flex;
    align-items: center;
    padding: 0 var(--sh-space-4);
    text-decoration: none;
  }
</style>
