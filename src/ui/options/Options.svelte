<!-- The Settings view body (board HLD §5.1); the page shell in src/ui/app/App.svelte owns loading and routing. -->
<script lang="ts">
  import { PRODUCT_NAME } from "../../config";
  import type { TrackerSnapshot } from "../../service/snapshot";
  import AppHeader from "../app/AppHeader.svelte";
  import Notice from "../kit/Notice.svelte";
  import { getServices } from "../services";
  import { goTo } from "../app-view";
  import AccountSection from "./AccountSection.svelte";
  import { sheetUrl } from "../sheet-url";
  import AppearanceSection from "./AppearanceSection.svelte";
  import BoardSection from "./BoardSection.svelte";
  import PreferencesSection from "./PreferencesSection.svelte";
  import LabelsSection from "./LabelsSection.svelte";
  import StatusModeSection from "./StatusModeSection.svelte";
  import StorageSection from "./StorageSection.svelte";
  import AboutFooter from "./AboutFooter.svelte";

  type Props = {
    snapshot: TrackerSnapshot;
    /** Formatted date of a recent "layout changed" health report, or null. */
    layoutChangedOn: string | null;
    onSwitch: () => void;
    onDisconnected: (s: TrackerSnapshot) => void;
  };
  let { snapshot, layoutChangedOn, onSwitch, onDisconnected }: Props = $props();
  const { about } = getServices();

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
  {#if layoutChangedOn}
    <div class="banner">
      <Notice title="LinkedIn page layout changed">
        <p>
          LinkedIn changed its page layout on {layoutChangedOn}. Dimming may not
          work until {PRODUCT_NAME} is updated.
          <a href={about.issuesUrl} target="_blank" rel="noreferrer">
            Report a problem
          </a>
        </p>
      </Notice>
    </div>
  {/if}
  <StorageSection
    {snapshot}
    {onSwitch}
    bind:working={trackerWorking}
    onClose={toBoard}
  />
  <!-- board HLD §9.2: Appearance goes right after Tracker. -->
  <AppearanceSection />
  <LabelsSection {snapshot} />
  <StatusModeSection {snapshot} />
  <PreferencesSection {snapshot} />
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
  /* The first section has nothing above it to separate from. */
  .column :global(.section:not(.section + .section)) {
    border-top: 0;
  }
</style>
