<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import AccountButton from "../google/AccountButton.svelte";
  import ChoiceCard from "./ChoiceCard.svelte";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const excel = $derived(ctl.kind === "excel");
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
{#if excel && ctl.notHere}
  <p>
    Your tracker is the Excel file “{ctl.notHere}”. Open it on this computer.
  </p>
{/if}
<div class="choices">
  <ChoiceCard
    id="choice-new"
    title="Create a new tracker"
    disabled={ctl.picking}
    onclick={ctl.chooseNew}
  >
    {#snippet icon()}
      <svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M7 3h10l5 5v17H7z" />
        <path d="M17 3v5h5" />
        <path d="M14.5 13v7M11 16.5h7" />
      </svg>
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
      <svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M7 3h10l5 5v17H7z" />
        <path d="M17 3v5h5" />
        <path d="M10.5 14h7M10.5 18h7M10.5 22h7" />
      </svg>
    {/snippet}
    {excel
      ? "Pick an Excel file you already use."
      : "Pick a sheet you already use from your Google Drive."}
  </ChoiceCard>
</div>
{#if excel}
  <p>
    <strong>
      Don't edit this file in Excel while you use {PRODUCT_NAME}. Changes made
      in both at the same time can be lost.
    </strong>
  </p>
{/if}
<div class="footer">
  <span class="links">
    <button type="button" class="link" onclick={ctl.back}>Back</button>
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

  .links,
  .account {
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-2);
  }
</style>
