<!-- add-page HLD §5: the toolbar popup. Rendering only; the rules live in the controller. -->
<script lang="ts">
  import { onMount } from "svelte";
  import type { Detail } from "@/tracker/details";
  import { createPopup } from "./controller.svelte";
  import { watchFile } from "@/ui/storage/watch";
  import AddedView from "./AddedView.svelte";
  import DetailsBand from "./DetailsBand.svelte";
  import JobForm from "@/ui/job-form/JobForm.svelte";
  import PopupHeader from "./PopupHeader.svelte";
  import { createListRoom } from "./list-room.svelte";
  import type { PopupServices } from "./services";

  let { services }: { services: PopupServices } = $props();
  // The services never change during the popup's life.
  // svelte-ignore state_referenced_locally
  const ctl = createPopup(services);
  const room = createListRoom();

  onMount(() => {
    const onHide = () => ctl.flush();
    window.addEventListener("pagehide", onHide);
    void ctl.init();
    const stopRoom = room.watch(window);
    const stopWatch = watchFile({
      rpc: services.rpc,
      backend: () => ctl.backend,
      doc: document,
    });
    return () => {
      stopWatch();
      stopRoom();
      window.removeEventListener("pagehide", onHide);
      ctl.destroy();
    };
  });

  // The one live region: it exists before its text changes, so every outcome is announced once.
  const jobText = $derived(
    ctl.status.kind === "duplicate"
      ? `${ctl.status.text} ${ctl.duplicateHint}`
      : ctl.status.text,
  );
  // A copy takes the region from the job's message, which is not read out again after it.
  let heard = $state<string | null>(null);
  $effect(() => {
    if (jobText !== heard) heard = null;
  });
  const announce = $derived(
    ctl.copying.outcome !== null || jobText === heard
      ? ctl.copying.announcement
      : jobText,
  );
  function copy(detail: Detail) {
    ctl.copying.copy(detail);
    heard = jobText;
  }
  const showTracker = $derived(ctl.view === "form" || ctl.view === "added");
</script>

<div role="status" class="sr-only">{announce}</div>

<main class={{ tall: room.tall }}>
  <PopupHeader
    tracker={showTracker ? ctl.sheetName : ""}
    onopenboard={() => void ctl.openBoard()}
  />

  {#if ctl.view === "form"}
    {#if ctl.nudge}
      {const n = $derived(ctl.nudge)}
      <div class="nudge sh-notice" role="status">
        <span>{n.name} is on in your tracker. Allow it in this browser?</span>
        <button type="button" onclick={() => void ctl.allowSite(n.siteId)}>
          Allow
        </button>
        <button type="button" onclick={() => void ctl.siteNotHere(n.siteId)}>
          Not here
        </button>
      </div>
    {/if}
    <JobForm
      ctl={ctl.jobForm}
      duplicateHint={ctl.duplicateHint}
      onOpenSheet={ctl.hasSheet ? () => void ctl.openSheet() : undefined}
      openLabel={ctl.words.openTracker}
      onlist={room.listOpen}
    />
  {:else if ctl.view === "added"}
    <AddedView {ctl} />
  {:else}
    <div class="body">
      {#if ctl.view === "setup"}
        <p>{ctl.setupText}</p>
        <button type="button" class="primary" onclick={() => void ctl.setUp()}>
          {ctl.setupButton}
        </button>
      {:else if ctl.view === "signin"}
        <p>{ctl.words.signInToAdd}</p>
        <button type="button" class="primary" onclick={() => void ctl.signIn()}>
          {ctl.signInButton}
        </button>
      {:else if ctl.view === "problem"}
        <p role="alert">{ctl.problem}</p>
        <button
          type="button"
          class="primary"
          onclick={() => void ctl.setUpAgain()}
        >
          {ctl.problemButton}
        </button>
      {:else if ctl.view === "readonly"}
        <p>{ctl.words.viewOnly}</p>
        <button
          type="button"
          class="primary"
          onclick={() => void ctl.openSheet()}
        >
          {ctl.words.openTracker}
        </button>
      {/if}
      <p class="out">{ctl.status.text}</p>
    </div>
  {/if}

  <DetailsBand
    band={ctl.band}
    outcome={ctl.copying.outcome}
    oncopy={copy}
    onedit={() => void ctl.openDetails()}
  />
</main>

<style>
  /* Chrome sizes the popup to its content up to 600px; past that the form body scrolls above its footer. */
  main {
    display: flex;
    flex-direction: column;
    max-height: 600px;
  }
  /* any-status HLD §4: the status list gets room below its field. */
  main.tall {
    min-height: 600px;
  }
  /* Bar, footer and the details band keep their size; only the form body gives way. */
  main > :global(header),
  main :global(.pp-footer) {
    flex: none;
  }
  .nudge {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sh-space-2);
    flex: none;
    border-radius: 0;
    border-width: 0 0 1px;
    padding: var(--sh-space-2) var(--sh-space-4);
    font-size: var(--sh-text-sm);
  }
  .nudge span {
    flex: 1 1 100%;
  }
  .body {
    padding: var(--sh-space-5) var(--sh-space-4) var(--sh-space-4);
  }
  .body p {
    margin: 0 0 var(--sh-space-3);
  }
  .body p.out:empty {
    margin: 0;
  }
</style>
