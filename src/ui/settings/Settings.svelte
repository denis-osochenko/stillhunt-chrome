<!-- The Settings view body (board HLD §5.1); the page shell in src/ui/app/App.svelte owns loading and routing. -->
<script lang="ts">
  import { tick } from "svelte";
  import { PRODUCT_NAME } from "@/config";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import AppHeader from "@/ui/app/AppHeader.svelte";
  import Notice from "@/ui/kit/Notice.svelte";
  import { getServices } from "@/ui/shared/services";
  import { goTo, type SettingsSection } from "@/ui/shared/app-view";
  import { createFileAccess } from "@/ui/file/access.svelte";
  import FileNotice from "@/ui/file/FileNotice.svelte";
  import AccountSection from "./sections/AccountSection.svelte";
  import { sheetUrl } from "@/ui/shared/sheet-url";
  import AppearanceSection from "./sections/AppearanceSection.svelte";
  import BoardSection from "./sections/BoardSection.svelte";
  import PreferencesSection from "./sections/PreferencesSection.svelte";
  import JobSitesSection from "./sections/JobSitesSection.svelte";
  import LabelsSection from "./sections/LabelsSection.svelte";
  import StatusModeSection from "./sections/StatusModeSection.svelte";
  import StorageSection from "./sections/StorageSection.svelte";
  import DisconnectSection from "./tracker/DisconnectSection.svelte";
  import MyDetailsSection from "./my-details/MyDetailsSection.svelte";
  import AboutFooter from "./AboutFooter.svelte";

  type Props = {
    snapshot: TrackerSnapshot;
    /** Sites with a recent "layout changed" health report: name and formatted date. */
    layoutChanged: { site: string; on: string }[];
    onSwitch: () => void;
    onDisconnected: (s: TrackerSnapshot) => void;
    /** The section the address asked for, until it is shown (my-details HLD §10). */
    section?: SettingsSection | null;
    onSectionShown?: () => void;
  };
  let {
    snapshot,
    layoutChanged,
    onSwitch,
    onDisconnected,
    section = null,
    onSectionShown,
  }: Props = $props();
  const { about, files, rpc } = getServices();
  const access = createFileAccess(files);
  // The answer arrives as a pushed snapshot, also a failed one.
  const readAgain = () =>
    void rpc("tracker.refresh", undefined).catch(() => undefined);

  // Reconnect, Refresh, Discard or Sign in is running in the Tracker section.
  let trackerWorking = $state(false);
  const sheet = $derived(sheetUrl(snapshot));
  const toBoard = () => goTo("board");

  /** Scrolls to the section's heading and focuses it; a section that is not on the page is ignored. */
  async function show(name: SettingsSection): Promise<void> {
    await tick();
    const heading = document.getElementById(`section-${name}`);
    heading?.scrollIntoView({ block: "start" });
    heading?.focus({ preventScroll: true });
    onSectionShown?.();
  }
  $effect(() => {
    if (section !== null) void show(section);
  });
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
  <div class="banner">
    <FileNotice
      {snapshot}
      {access}
      onAllowed={readAgain}
      onSetUpAgain={onSwitch}
    />
  </div>
  <StorageSection
    {snapshot}
    {onSwitch}
    bind:working={trackerWorking}
    onClose={toBoard}
  />
  <!-- board HLD §9.2: Appearance goes right after Tracker. -->
  <AppearanceSection />
  <!-- my-details HLD §9: before Statuses; what was typed never crosses to another tracker. -->
  {#key snapshot.source?.id}
    <MyDetailsSection {snapshot} />
  {/key}
  <LabelsSection {snapshot} />
  <StatusModeSection {snapshot} />
  <PreferencesSection {snapshot} />
  <JobSitesSection {snapshot} />
  <!-- board HLD §9.2: Board goes right after Adding jobs. -->
  <BoardSection {snapshot} />
  {#if snapshot.backend === "excel"}
    <DisconnectSection disabled={trackerWorking} {onDisconnected} />
  {:else}
    <AccountSection {snapshot} disabled={trackerWorking} {onDisconnected} />
  {/if}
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
  .banner:not(:empty) {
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
