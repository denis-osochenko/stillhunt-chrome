<script lang="ts">
  import ChoiceCard from "@/ui/kit/ChoiceCard.svelte";
  import { focusOnMount } from "../focus";
  import AccountButton from "./AccountButton.svelte";
  import type { SetupView } from "../types";
  import type { GoogleFlow } from "./flow.svelte";

  let { ctl, flow }: { ctl: SetupView; flow: GoogleFlow } = $props();
</script>

<h2 tabindex="-1" {@attach focusOnMount}>{ctl.heading}</h2>
<div class="choices">
  <ChoiceCard
    id="choice-new"
    title="Create a new tracker"
    disabled={ctl.picking}
    onclick={flow.chooseNew}
  >
    {#snippet icon()}
      <svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M7 3h10l5 5v17H7z" />
        <path d="M17 3v5h5" />
        <path d="M14.5 13v7M11 16.5h7" />
      </svg>
    {/snippet}
    A new Google Sheet, set up and ready. Name and folder come next.
  </ChoiceCard>
  <ChoiceCard
    id="choice-existing"
    title="Open an existing tracker"
    disabled={ctl.picking}
    onclick={flow.chooseExisting}
  >
    {#snippet icon()}
      <svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M7 3h10l5 5v17H7z" />
        <path d="M17 3v5h5" />
        <path d="M10.5 14h7M10.5 18h7M10.5 22h7" />
      </svg>
    {/snippet}
    Pick a sheet you already use from your Google Drive.
  </ChoiceCard>
</div>
<div class="footer">
  <span class="actions">
    <button type="button" disabled={ctl.picking} onclick={ctl.back}>
      Back
    </button>
    {#if ctl.canCancel}
      <button type="button" class="link" onclick={ctl.cancel}>Cancel</button>
    {/if}
  </span>
  <span class="account">
    <span class="muted">Wrong Google account?</span>
    <AccountButton {flow} disabled={ctl.picking} />
  </span>
</div>

<style>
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
