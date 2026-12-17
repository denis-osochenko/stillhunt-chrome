<!-- add-page HLD §5: the toolbar popup. Rendering only; the rules live in the controller. -->
<script lang="ts">
  import { onMount } from "svelte";
  import { createPopup } from "./controller.svelte";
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
</script>

<main class:tall={ctl.view === "form" || ctl.view === "added"}>
  <PopupHeader
    tracker={ctl.sheetName}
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
      <!-- Stays in the page when empty so screen readers announce changes. -->
      <p role="status">{ctl.status.text}</p>
    </div>
  {/if}
</main>

<style>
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
  .body p[role="status"]:empty {
    margin: 0;
  }
</style>
