<!-- The options page as one app: set-up, Board and Settings views (board HLD §5.1). -->
<script lang="ts">
  import { onMount, untrack } from "svelte";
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
  import { goTo, hashOf, sectionOfHash } from "@/ui/shared/app-view";
  import { setServices, type Services } from "@/ui/shared/services";
  import { titleFor, unconfigured, viewFor } from "./router";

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
      !forceOnboarding &&
      snapshot === null &&
      onboarding !== true &&
      !switching,
  );

  // my-details HLD §7.3: an address that names a section shows Settings, so it leaves a
  // switch and set-up's last step. Without a tracker there is nothing to show.
  const section = $derived(sectionOfHash(hash));
  $effect(() => {
    if (section === undefined || !snapshot || unconfigured(snapshot)) return;
    switching = false;
    if (onboarding === false) return;
    onboarding = false;
    untrack(() => onOnboardingFinished?.());
  });

  /** Back to `#settings`, so that asking for the same section again changes the address. */
  function sectionShown() {
    const { pathname, search } = location;
    history.replaceState(null, "", pathname + search + hashOf("settings"));
    hash = location.hash;
  }

  $effect(() => {
    document.title = titleFor(boardFirstLoad ? "board" : view);
  });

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
    if (onboarding === null) onboarding = forceOnboarding || unconfigured(s);
    // Latch: once set-up shows, it stays until the done step's Open board, so a pushed
    // configured snapshot cannot replace the done step.
    if (unconfigured(s) && onboarding === false) onboarding = true;
  }

  // One load for both views.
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
    const stopHealth = healthSource.subscribe((h) => (healths = h));
    healthSource
      .read()
      .then((h) => (healths = healths.length ? healths : h))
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
    goTo("board");
    hash = location.hash;
  }
</script>

<svelte:window onhashchange={() => (hash = location.hash)} />

{#if boardFirstLoad || (snapshot && view === "board" && onboarding !== null)}
  <!-- One branch, so the board keeps its state when the first load ends. -->
  <Board onunconfigured={() => (onboarding = true)} />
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
