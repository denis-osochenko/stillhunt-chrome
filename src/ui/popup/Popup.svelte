<!-- add-page HLD §5: the toolbar popup. Rendering only; the rules live in the controller. -->
<script lang="ts">
  import { onMount } from "svelte";
  import { createPopup } from "./controller.svelte";
  import {
    DUPLICATE_HINT_POPUP_FILE,
    DUPLICATE_HINT,
  } from "@/ui/job-form/types";
  import AddedView from "./AddedView.svelte";
  import JobForm from "@/ui/job-form/JobForm.svelte";
  import PopupHeader from "./PopupHeader.svelte";
  import type { PopupServices } from "./services";

  let { services }: { services: PopupServices } = $props();
  // The services never change during the popup's life.
  // svelte-ignore state_referenced_locally
  const ctl = createPopup(services);

  onMount(() => {
    const onHide = () => ctl.flush();
    window.addEventListener("pagehide", onHide);
    void ctl.init();
    return () => {
      window.removeEventListener("pagehide", onHide);
      ctl.destroy();
    };
  });

  // The one live region: it exists before its text changes, so every outcome is announced once.
  const announce = $derived(
    ctl.status.kind === "duplicate"
      ? `${ctl.status.text} ${
          ctl.excel ? DUPLICATE_HINT_POPUP_FILE : DUPLICATE_HINT
        }`
      : ctl.status.text,
  );
  const showTracker = $derived(ctl.view === "form" || ctl.view === "added");
</script>

<div role="status" class="sr-only">{announce}</div>

<main>
  <PopupHeader
    tracker={showTracker ? ctl.sheetName : ""}
    trackerTip={ctl.excel && showTracker ? ctl.sheetName : undefined}
    onopenboard={() => void ctl.openBoard()}
  />

  {#if ctl.view === "form"}
    {#if ctl.nudge}
      {@const n = ctl.nudge}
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
      onOpenSheet={ctl.excel ? undefined : () => void ctl.openSheet()}
      dupHint={ctl.excel ? DUPLICATE_HINT_POPUP_FILE : undefined}
    />
  {:else if ctl.view === "added"}
    <AddedView {ctl} />
  {:else}
    <div class="body">
      {#if ctl.view === "setup"}
        {#if ctl.excelNote !== null}
          <!-- PRD §7.3: the same line as the options page's Create or open. -->
          <p>
            Your tracker is the Excel file “{ctl.excelNote}”. Open it on this
            computer.
          </p>
        {:else}
          <p>No tracker is set up yet.</p>
        {/if}
        <button type="button" class="primary" onclick={() => void ctl.setUp()}>
          Set up tracker
        </button>
      {:else if ctl.view === "signin"}
        <p>Sign in to Google to add jobs.</p>
        <button type="button" class="primary" onclick={() => void ctl.signIn()}>
          Sign in
        </button>
      {:else if ctl.view === "file"}
        <!-- PRD §7.2: the file problem replaces the form; Set up again re-enters set-up. -->
        <p>{ctl.fileProblemText}</p>
        <button
          type="button"
          class="primary"
          onclick={() => void ctl.setUpAgain()}
        >
          Set up again
        </button>
      {:else if ctl.view === "readonly"}
        <p>This spreadsheet is view-only, so jobs can't be added.</p>
        <button
          type="button"
          class="primary"
          onclick={() => void ctl.openSheet()}
        >
          Open sheet
        </button>
      {/if}
      <p class="out">{ctl.status.text}</p>
    </div>
  {/if}
</main>

<style>
  /* Chrome sizes the popup to its content up to 600px; past that the form body scrolls above its footer. */
  main {
    display: flex;
    flex-direction: column;
    max-height: 600px;
  }
  /* Bar and footer keep their size; only the form body gives way. */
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
