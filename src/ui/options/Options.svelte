<script lang="ts">
  import { onMount } from "svelte";
  import { PRODUCT_NAME } from "../../config";
  import type { SiteHealth } from "../../service/site-health";
  import type { TrackerSnapshot } from "../../service/snapshot";
  import { describeError } from "../errors";
  import { setServices, type Services } from "../services";
  import BrandBar from "../kit/BrandBar.svelte";
  import Notice from "../kit/Notice.svelte";
  import Section from "../kit/Section.svelte";
  import Onboarding from "../onboarding/Onboarding.svelte";
  import AccountSection from "./AccountSection.svelte";
  import { sheetUrl } from "./sheet-url";
  import PreferencesSection from "./PreferencesSection.svelte";
  import LabelsSection from "./LabelsSection.svelte";
  import StatusModeSection from "./StatusModeSection.svelte";
  import StorageSection from "./StorageSection.svelte";
  import AboutFooter from "./AboutFooter.svelte";

  type Props = {
    services: Services;
    /** `?onboarding=1`: the installer opened the page to set up a tracker. */
    forceOnboarding: boolean;
    /** Called once onboarding is done, e.g. to drop `?onboarding=1` from the address. */
    onOnboardingFinished?: () => void;
    /** Clock for the banner's 7-day window. */
    now?: () => number;
  };
  let {
    services,
    forceOnboarding,
    onOnboardingFinished,
    now = Date.now,
  }: Props = $props();
  // The context holds the object given at start; the page never swaps services.
  // svelte-ignore state_referenced_locally
  setServices(services);
  // svelte-ignore state_referenced_locally
  const { rpc, snapshots, health: healthSource, about } = services;

  const WEEK_MS = 7 * 86_400_000;
  let health = $state<SiteHealth | null>(null);
  const layoutChangedOn = $derived.by(() => {
    const t = now();
    return health?.state === "layout-changed" &&
      t - health.at >= 0 &&
      t - health.at < WEEK_MS
      ? new Date(health.at).toLocaleDateString(undefined, {
          dateStyle: "medium",
        })
      : null;
  });

  let snapshot = $state<TrackerSnapshot | null>(null);
  // Decided once: the done step of onboarding must stay up after the snapshot turns configured.
  let onboarding = $state<boolean | null>(null);
  let switching = $state(false);
  // Reconnect, Refresh, Discard or Sign in is running in the Tracker section.
  let trackerWorking = $state(false);
  let loadError = $state("");

  const unconfigured = (s: TrackerSnapshot | null) =>
    s === null || s.backend === null || s.error?.code === "NotConfigured";

  /** A pushed snapshot always wins; a read never replaces a newer one. */
  function adopt(s: TrackerSnapshot, pushed: boolean) {
    if (
      !pushed &&
      snapshot !== null &&
      (s.loadedAt ?? 0) < (snapshot.loadedAt ?? 0)
    )
      return;
    snapshot = s;
  }

  async function load() {
    loadError = "";
    const stored = await snapshots.read();
    let first = stored;
    if (first === null) {
      try {
        first = await rpc("tracker.load", undefined);
      } catch (e) {
        if ((e as { code?: string } | null)?.code !== "NotConfigured") {
          loadError = describeError(e).message;
          onboarding = forceOnboarding;
          return;
        }
      }
    }
    if (first !== null) adopt(first, false);
    onboarding = forceOnboarding || unconfigured(snapshot);
    if (stored !== null) {
      // Show what was stored, then ask the worker for a fresh copy.
      try {
        const fresh = await rpc("tracker.load", undefined);
        adopt(fresh, false);
        // The stored copy can be out of date: the tracker is no longer connected.
        if (unconfigured(snapshot)) onboarding = true;
      } catch {
        /* the stored copy stays */
      }
    }
  }

  function retry() {
    onboarding = null;
    void load();
  }

  onMount(() => {
    const stop = snapshots.subscribe((s) => adopt(s, true));
    const stopHealth = healthSource.subscribe((h) => (health = h));
    healthSource
      .read()
      .then((h) => (health ??= h))
      .catch(() => {});
    void load();
    return () => {
      stop();
      stopHealth();
    };
  });

  function disconnected(s: TrackerSnapshot) {
    adopt(s, true);
    onboarding = true;
  }

  function finished() {
    switching = false;
    onboarding = false;
    onOnboardingFinished?.();
  }
</script>

<!-- add-page HLD §8: the bar spans the window, the column below it is page-w wide. -->
<BrandBar
  size="page"
  narrow={onboarding === true || switching}
  title={onboarding || switching
    ? `Set up ${PRODUCT_NAME}`
    : `${PRODUCT_NAME} settings`}
>
  {#snippet actions()}
    {#if !onboarding && !switching && snapshot && sheetUrl(snapshot)}
      <a
        class="open-sheet"
        href={sheetUrl(snapshot)}
        target="_blank"
        rel="noreferrer">Open sheet</a
      >
    {/if}
  {/snippet}
</BrandBar>

{#if onboarding === null && !loadError}
  <main class="column">
    <p role="status">Loading…</p>
  </main>
{:else if onboarding || switching}
  <Onboarding
    onCancel={switching ? () => (switching = false) : undefined}
    onFinished={finished}
  />
{:else if snapshot}
  <main class="column">
    {#if layoutChangedOn}
      <div class="banner">
        <Notice title="LinkedIn page layout changed">
          <p>
            LinkedIn changed its page layout on {layoutChangedOn}. Dimming may
            not work until {PRODUCT_NAME} is updated.
            <a href={about.issuesUrl} target="_blank" rel="noreferrer"
              >Report a problem</a
            >
          </p>
        </Notice>
      </div>
    {/if}
    <StorageSection
      {snapshot}
      onSwitch={() => (switching = true)}
      bind:working={trackerWorking}
    />
    <LabelsSection {snapshot} />
    <StatusModeSection {snapshot} />
    <PreferencesSection {snapshot} />
    <AccountSection
      {snapshot}
      disabled={trackerWorking}
      onDisconnected={disconnected}
    />
    <Section title="Good to know" id="section-good-to-know">
      <ul class="muted">
        <li>
          A Status dropdown you deleted is added back the next time {PRODUCT_NAME}
          updates the formatting, for example after you add a label.
        </li>
      </ul>
    </Section>
  </main>
  <AboutFooter />
{:else}
  <main class="column">
    <p role="alert">{loadError || describeError(undefined).message}</p>
    <div class="actions">
      <button class="primary" onclick={retry}>Try again</button>
    </div>
  </main>
{/if}

<style>
  /* The bar is full width, so the page container gives up its own width. */
  :global(#app) {
    max-width: none;
    padding: 0;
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
  ul {
    margin: 0;
    padding-left: var(--sh-space-5);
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
  /* The first section has nothing above it to separate from. */
  .column :global(.section:not(.section + .section)) {
    border-top: 0;
  }
</style>
