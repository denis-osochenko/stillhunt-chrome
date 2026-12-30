<!-- The options page as one app: set-up, Board and Settings views (board HLD §5.1). -->
<script lang="ts">
  import { onMount, tick } from "svelte";
  import { PRODUCT_NAME } from "@/config";
  import { APP_VIEWS, type AppView } from "@/platform/app-page";
  import { siteById } from "@/sites/catalog";
  import type { SiteHealth } from "@/service/contract/site-health";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import Board from "@/ui/board/Board.svelte";
  import { describeError } from "@/ui/shared/error-text";
  import BrandBar from "@/ui/kit/BrandBar.svelte";
  import Onboarding from "@/ui/onboarding/Onboarding.svelte";
  import Settings from "@/ui/settings/Settings.svelte";
  import { watchFile } from "@/ui/storage/watch";
  import {
    goTo,
    hashOf,
    sectionOfHash,
    type SettingsSection,
  } from "@/ui/shared/app-view";
  import { setServices, type Services } from "@/ui/shared/services";
  import { setupFor, titleFor, unconfigured, viewFor } from "./router";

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
  const { rpc, snapshots, health: healthSource } = services;

  const WEEK_MS = 7 * 86_400_000;
  let healths = $state<SiteHealth[]>([]);
  const layoutChanged = $derived.by(() => {
    const t = now();
    return healths
      .filter(
        (h) =>
          h.state === "layout-changed" && t - h.at >= 0 && t - h.at < WEEK_MS,
      )
      .map((h) => ({
        site: siteById(h.siteId)?.name ?? h.siteId,
        on: new Date(h.at).toLocaleDateString(undefined, {
          dateStyle: "medium",
        }),
      }));
  });

  let snapshot = $state<TrackerSnapshot | null>(null);
  // Decided once: the done step of onboarding must stay up after the snapshot turns configured.
  let onboarding = $state<boolean | null>(null);
  let switching = $state(false);
  let loadError = $state("");
  let hash = $state(location.hash);
  let setup = $state<Onboarding>();
  // The section of Settings the address asks for, until Settings has shown it (my-details HLD §10).
  let section = $state<SettingsSection | null>(sectionOfHash(location.hash));
  // The forced set-up holds until set-up ends once.
  // svelte-ignore state_referenced_locally
  let forced = $state(forceOnboarding);

  /** One markup branch per view-table row: a new APP_VIEWS entry fails typecheck here until the markup grows a branch for it. */
  const RENDERED: Record<AppView, true> = { board: true, settings: true };
  // Dev-only tripwire for the record above.
  if (import.meta.env.DEV && Object.keys(RENDERED).length !== APP_VIEWS.length)
    console.error("RENDERED is out of sync with APP_VIEWS");

  const view = $derived(
    viewFor(snapshot, hash, onboarding === true || switching),
  );

  // PRD §4: before the first load ends, or after it failed, `#board` shows the board's own
  // header, outlines and first-load error rather than the settings bar. A forced set-up never does.
  const boardFirstLoad = $derived(
    hash === hashOf("board") &&
      !forced &&
      snapshot === null &&
      onboarding !== true &&
      !switching,
  );

  $effect(() => {
    document.title = titleFor(boardFirstLoad ? "board" : view);
  });

  const needsSetup = (s: TrackerSnapshot | null): boolean =>
    forced || unconfigured(s);

  /** A pushed snapshot always wins; a read never replaces a newer one. */
  function adopt(s: TrackerSnapshot, pushed: boolean) {
    if (
      !pushed &&
      snapshot !== null &&
      (s.loadedAt ?? 0) < (snapshot.loadedAt ?? 0)
    )
      return;
    snapshot = s;
    // A snapshot makes an earlier failed load stale.
    loadError = "";
    if (onboarding === null) onboarding = needsSetup(s);
    // Latch: once set-up shows, it stays until the done step's Open board, so a pushed
    // configured snapshot cannot replace the done step.
    if (unconfigured(s) && onboarding === false) onboarding = true;
  }

  // One load for both views.
  async function load() {
    loadError = "";
    const stored = await snapshots.read();
    // A stored "no tracker" can be older than the settings Chrome has synced since, and set-up
    // is built from what it is told first. So only the worker's answer may lead to set-up.
    const shown = stored !== null && !needsSetup(stored);
    if (shown) adopt(stored, false);
    try {
      adopt(await rpc("tracker.load", undefined), false);
    } catch (e) {
      // A stored copy that is on screen stays.
      if (stored !== null) {
        if (!shown) adopt(stored, false);
      } else if ((e as { code?: string } | null)?.code !== "NotConfigured") {
        loadError = describeError(e).message;
        onboarding = forced;
        return;
      }
    }
    // The copy on screen can be out of date: the tracker is no longer connected.
    if (shown && unconfigured(snapshot)) onboarding = true;
    onboarding ??= needsSetup(snapshot);
  }

  /**
   * The connection changed, e.g. the profile's settings have synced. A set-up in which nothing
   * is chosen yet follows the new tracker; one the user has gone into stays as it is.
   */
  async function connectionChanged() {
    if (onboarding === false || (setup && !setup.untouched())) return;
    const s = await rpc("tracker.load", undefined).catch(() => null);
    await tick();
    if (s === null || !setup?.untouched()) return;
    adopt(s, true);
    if (!unconfigured(s)) {
      onboarding = false;
      onOnboardingFinished?.();
      return;
    }
    const { current } = setupFor(s);
    if (current) setup.follow(current);
  }

  function retry() {
    onboarding = null;
    void load();
  }

  onMount(() => {
    const stop = snapshots.subscribe((s) => adopt(s, true));
    const stopHealth = healthSource.subscribe((h) => (healths = h));
    healthSource
      .read()
      .then((h) => (healths = healths.length ? healths : h))
      .catch(() => {});
    const stopConnection = services.connection.subscribe(
      () => void connectionChanged(),
    );
    const stopWatch = watchFile({
      rpc,
      backend: () => snapshot?.backend ?? null,
      doc: document,
    });
    void load();
    return () => {
      stopWatch();
      stopConnection();
      stop();
      stopHealth();
    };
  });

  function disconnected(s: TrackerSnapshot) {
    adopt(s, true);
    onboarding = true;
  }

  function leaveSetup() {
    forced = false;
    switching = false;
    onboarding = false;
    onOnboardingFinished?.();
  }

  function finished() {
    leaveSetup();
    goTo("board");
    hash = location.hash;
  }

  // Edit and Add in the popup promise the section in the page that is open, also when that page
  // is still set-up or an unfinished Switch. Without a tracker set-up wins.
  $effect(() => {
    if (section === null || snapshot === null) return;
    if (unconfigured(snapshot)) section = null;
    else if (onboarding === true || switching) leaveSetup();
  });

  function readAddress() {
    hash = location.hash;
    section = sectionOfHash(hash);
  }

  /** Asking for the section again is a change of address again, and a reload does not jump. */
  function sectionShown() {
    section = null;
    history.replaceState(history.state, "", hashOf("settings"));
    hash = location.hash; // replaceState fires no hashchange
  }
</script>

<svelte:window onhashchange={readAddress} />

{#if boardFirstLoad || (snapshot && view === "board" && onboarding !== null)}
  <!-- One branch, so the board keeps its state when the first load ends. -->
  <Board
    onunconfigured={() => (onboarding = true)}
    onsetup={() => (switching = true)}
  />
{:else if onboarding === null && !loadError}
  <BrandBar size="page" title={`${PRODUCT_NAME} settings`} />
  <main class="column">
    <p role="status">Loading…</p>
  </main>
{:else if !snapshot && !onboarding}
  <BrandBar size="page" title={`${PRODUCT_NAME} settings`} />
  <main class="column">
    <p role="alert">{loadError || describeError(undefined).message}</p>
    <div class="actions">
      <button class="primary" onclick={retry}>Try again</button>
    </div>
  </main>
{:else if view === "setup"}
  <!-- add-page HLD §8: the bar spans the window, the column below it is page-w wide. -->
  <BrandBar size="page" narrow title={`Set up ${PRODUCT_NAME}`} />
  <Onboarding
    bind:this={setup}
    {...setupFor(snapshot)}
    onCancel={switching ? () => (switching = false) : undefined}
    onFinished={finished}
  />
{:else if view === "settings" && snapshot}
  <Settings
    {snapshot}
    {layoutChanged}
    onSwitch={() => (switching = true)}
    onDisconnected={disconnected}
    {section}
    onSectionShown={sectionShown}
  />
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
</style>
