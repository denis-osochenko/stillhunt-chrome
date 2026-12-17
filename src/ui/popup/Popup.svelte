<!-- add-page HLD §5: the toolbar popup. Rendering only; the rules live in the controller. -->
<script lang="ts">
  import { onMount } from "svelte";
  import { createPopup, DUPLICATE_HINT } from "./controller.svelte";
  import AddedView from "./AddedView.svelte";
  import PopupForm from "./PopupForm.svelte";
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
      ? `${ctl.status.text} ${DUPLICATE_HINT}`
      : ctl.status.text,
  );
  const showTracker = $derived(ctl.view === "form" || ctl.view === "added");
</script>

<div role="status" class="sr-only">{announce}</div>

<main class:tall={ctl.view === "form" || ctl.view === "added"}>
  <PopupHeader
    tracker={showTracker ? ctl.sheetName : ""}
    onsettings={() => void ctl.openSettings()}
  />

  {#if ctl.view === "form"}
    <PopupForm {ctl} />
  {:else if ctl.view === "added"}
    <AddedView {ctl} />
  {:else}
    <div class="body">
      {#if ctl.view === "setup"}
        <p>No tracker is set up yet.</p>
        <button type="button" class="primary" onclick={() => void ctl.setUp()}
          >Set up tracker</button
        >
      {:else if ctl.view === "signin"}
        <p>Sign in to Google to add jobs.</p>
        <button type="button" class="primary" onclick={() => void ctl.signIn()}
          >Sign in</button
        >
      {:else if ctl.view === "readonly"}
        <p>This spreadsheet is view-only, so jobs can't be added.</p>
        <button
          type="button"
          class="primary"
          onclick={() => void ctl.openSheet()}>Open sheet</button
        >
      {/if}
      <p class="out">{ctl.status.text}</p>
    </div>
  {/if}
</main>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  main {
    width: 360px;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
  }
  main.tall {
    height: 520px;
  }
  .body {
    padding: 16px;
  }
  .body p {
    margin: 0 0 12px;
  }
  .body p.out:empty {
    margin: 0;
  }
</style>
