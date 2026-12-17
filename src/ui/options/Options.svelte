<script lang="ts">
  import { onMount } from "svelte";
  import { PRODUCT_NAME } from "../../config";
  import type { SiteHealth } from "../../service/site-health";
  import type { TrackerSnapshot } from "../../service/snapshot";
  import { describeError } from "../errors";
  import { setServices, type Services } from "../services";
  import Mark from "../Mark.svelte";
  import Onboarding from "../onboarding/Onboarding.svelte";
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

{#if onboarding === null && !loadError}
  <p role="status">Loading…</p>
{:else if onboarding || switching}
  <Onboarding
    onCancel={switching ? () => (switching = false) : undefined}
    onFinished={finished}
  />
{:else if snapshot}
  <main>
    <h1><Mark />{PRODUCT_NAME} settings</h1>
    {#if layoutChangedOn}
      <p class="notice">
        LinkedIn changed its page layout on {layoutChangedOn}. Dimming may not
        work until {PRODUCT_NAME} is updated.
        <a href={about.issuesUrl} target="_blank" rel="noreferrer"
          >Report a problem</a
        >
      </p>
    {/if}
    <StorageSection
      {snapshot}
      onSwitch={() => (switching = true)}
      onDisconnected={disconnected}
    />
    <StatusModeSection {snapshot} />
    <PreferencesSection {snapshot} />
    <LabelsSection {snapshot} />
    <section aria-label="Good to know">
      <h2>Good to know</h2>
      <ul class="muted">
        <li>
          A Status dropdown you deleted is added back the next time {PRODUCT_NAME}
          updates the formatting, for example after you add a label.
        </li>
      </ul>
    </section>
  </main>
  <AboutFooter />
{:else}
  <main>
    <h1><Mark />{PRODUCT_NAME} settings</h1>
    <p role="alert">{loadError || describeError(undefined).message}</p>
    <div class="actions">
      <button class="primary" onclick={retry}>Try again</button>
    </div>
  </main>
{/if}
