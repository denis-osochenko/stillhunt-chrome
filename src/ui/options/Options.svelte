<!-- The Settings view body (board HLD §5.1); the page shell in src/ui/app/App.svelte owns loading and routing. -->
<script lang="ts">
  import { PRODUCT_NAME } from "../../config";
  import type { TrackerSnapshot } from "../../service/snapshot";
  import AppHeader from "../app/AppHeader.svelte";
  import Notice from "../kit/Notice.svelte";
  import { getServices } from "../services";
  import AccountSection from "./AccountSection.svelte";
  import { sheetUrl } from "./sheet-url";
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
</script>

<AppHeader>
  {#snippet subtitle()}Settings{/snippet}
  {#snippet actions()}
    {#if sheet}
      <a class="open-sheet" href={sheet} target="_blank" rel="noreferrer">
        Open sheet
      </a>
    {/if}
    <button class="back" onclick={() => (location.hash = "#board")}>
      ← Board
    </button>
  {/snippet}
</AppHeader>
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
  <StorageSection {snapshot} {onSwitch} bind:working={trackerWorking} />
  <LabelsSection {snapshot} />
  <StatusModeSection {snapshot} />
  <PreferencesSection {snapshot} />
  <!-- board HLD §9.2: Board and Appearance go right after Adding jobs. -->
  <BoardSection {snapshot} />
  <AppearanceSection />
  <AccountSection {snapshot} disabled={trackerWorking} {onDisconnected} />
</main>
<AboutFooter />

<style>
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
  /* A link dressed as a button, in the bar's colours. */
  .open-sheet {
    display: inline-flex;
    align-items: center;
    min-height: var(--sh-control);
    padding: 0 var(--sh-space-4);
    border: 1px solid var(--sh-bar-line);
    border-radius: var(--sh-radius);
    color: var(--sh-bar-text);
    font-size: var(--sh-text-sm);
    font-weight: var(--sh-weight-semibold);
    text-decoration: none;
  }
  .open-sheet:hover {
    border-color: var(--sh-bar-text);
  }
  /* The light button of the bar (mockup screen 9). */
  .back {
    background: var(--sh-bar-text);
    border-color: var(--sh-bar-text);
    color: var(--sh-bar);
  }
  /* base.css's page hover would turn it translucent and lose it on the bar. */
  .back:hover:not(:disabled) {
    background: color-mix(in srgb, var(--sh-bar-text) 85%, var(--sh-bar));
    border-color: color-mix(in srgb, var(--sh-bar-text) 85%, var(--sh-bar));
  }
  /* The first section has nothing above it to separate from. */
  .column :global(.section:not(.section + .section)) {
    border-top: 0;
  }
</style>
