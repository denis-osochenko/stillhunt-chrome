<script lang="ts">
  import { focusOnMount } from "../focus";
  import ChoiceCard from "../excel/ChoiceCard.svelte";
  import AccountButton from "./AccountButton.svelte";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<div class="choices">
  <ChoiceCard
    id="choice-new"
    title="Create a new tracker"
    disabled={ctl.picking}
    onclick={ctl.chooseNew}
  >
    {#snippet icon()}
      <path d="M7 3h10l5 5v17H7z" />
      <path d="M17 3v5h5" />
      <path d="M14.5 13v7M11 16.5h7" />
    {/snippet}
    A new Google Sheet, set up and ready. Name and folder come next.
  </ChoiceCard>
  <ChoiceCard
    id="choice-existing"
    title="Open an existing tracker"
    disabled={ctl.picking}
    onclick={ctl.chooseExisting}
  >
    {#snippet icon()}
      <path d="M7 3h10l5 5v17H7z" />
      <path d="M17 3v5h5" />
      <path d="M10.5 14h7M10.5 18h7M10.5 22h7" />
    {/snippet}
    Pick a sheet you already use from your Google Drive.
  </ChoiceCard>
</div>
<div class="footer">
  <span class="ways-out">
    <button
      type="button"
      class="link"
      disabled={ctl.picking}
      onclick={ctl.back}
    >
      Back
    </button>
    {#if ctl.canCancel}
      <button type="button" class="link" onclick={ctl.cancel}>Cancel</button>
    {/if}
  </span>
  <span class="account">
    <span class="muted">Wrong Google account?</span>
    <AccountButton {ctl} disabled={ctl.picking} />
  </span>
</div>

<style>
  .choices {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: var(--sh-space-3);
  }

  .ways-out {
    display: flex;
    gap: var(--sh-space-4);
  }

  .footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-2);
  }

  .account {
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-2);
  }
</style>
