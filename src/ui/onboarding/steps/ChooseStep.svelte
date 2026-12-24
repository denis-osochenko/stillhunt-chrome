<!-- Create or open, for either storage (initial PRD §4.1, Excel PRD §4.2). -->
<script lang="ts">
  import { DONT_EDIT_BOTH } from "@/ui/file/notes";
  import ChoiceCard from "@/ui/kit/ChoiceCard.svelte";
  import { focusOnMount } from "../shared/focus";
  import AccountButton from "./AccountButton.svelte";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const excel = $derived(ctl.storage === "excel");
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<!-- Another computer's tracker, a refused file (Excel PRD §4.4, §7.3). -->
{#if ctl.elsewhere}<p>{ctl.elsewhere}</p>{/if}
{#if ctl.refused}<p class="sh-notice" role="alert">{ctl.refused}</p>{/if}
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
    {excel
      ? "A new Excel file, set up and ready. Name and place come next."
      : "A new Google Sheet, set up and ready. Name and folder come next."}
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
    {excel
      ? "Pick an Excel file you already use."
      : "Pick a sheet you already use from your Google Drive."}
  </ChoiceCard>
</div>
{#if excel}
  <p><strong>{DONT_EDIT_BOTH}</strong></p>
  {#if ctl.switching}
    <p class="muted">
      This changes the tracker on every computer that uses this Chrome profile.
    </p>
  {/if}
{/if}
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
  {#if !excel}
    <span class="account">
      <span class="muted">Wrong Google account?</span>
      <AccountButton {ctl} disabled={ctl.picking} />
    </span>
  {/if}
</div>

<style>
  .choices {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: var(--sh-space-3);
  }

  .footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-2);
  }

  .account,
  .ways-out {
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-2);
  }
</style>
