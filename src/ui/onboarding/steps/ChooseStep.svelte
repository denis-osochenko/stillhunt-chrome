<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import AccountButton from "./AccountButton.svelte";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const excel = $derived(ctl.storage === "excel");
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
{#if excel && ctl.elsewhereName}
  <p>
    Your tracker is the Excel file “{ctl.elsewhereName}”. Open it on this
    computer.
  </p>
{/if}
{#if excel && ctl.switching}
  <p class="muted">
    This changes the tracker on every computer that uses this Chrome profile.
  </p>
{:else if excel && ctl.elsewhereName}
  <p class="muted">
    A new tracker or another file changes the tracker on every computer that
    uses this Chrome profile.
  </p>
{/if}
<div class="choices">
  <button
    type="button"
    class="choice"
    aria-labelledby="choice-new-title"
    aria-describedby="choice-new-desc"
    disabled={ctl.picking}
    onclick={ctl.chooseNew}
  >
    <svg viewBox="0 0 28 28" aria-hidden="true">
      <path d="M7 3h10l5 5v17H7z" />
      <path d="M17 3v5h5" />
      <path d="M14.5 13v7M11 16.5h7" />
    </svg>
    <span class="title" id="choice-new-title">Create a new tracker</span>
    <span class="desc" id="choice-new-desc">
      {excel
        ? "A new Excel file, set up and ready. Name and place come next."
        : "A new Google Sheet, set up and ready. Name and folder come next."}
    </span>
  </button>
  <button
    type="button"
    class="choice"
    aria-labelledby="choice-existing-title"
    aria-describedby="choice-existing-desc"
    disabled={ctl.picking}
    onclick={ctl.chooseExisting}
  >
    <svg viewBox="0 0 28 28" aria-hidden="true">
      <path d="M7 3h10l5 5v17H7z" />
      <path d="M17 3v5h5" />
      <path d="M10.5 14h7M10.5 18h7M10.5 22h7" />
    </svg>
    <span class="title" id="choice-existing-title">
      Open an existing tracker
    </span>
    <span class="desc" id="choice-existing-desc">
      {excel
        ? "Pick an Excel file you already use."
        : "Pick a sheet you already use from your Google Drive."}
    </span>
  </button>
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
  <span class="nav">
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

  .choice {
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sh-space-2);
    padding: var(--sh-space-5);
    min-height: 0;
    border-radius: var(--sh-radius-lg);
    text-align: left;
    font-weight: var(--sh-weight-regular);
    line-height: var(--sh-leading);
    background: var(--sh-surface);
  }

  .choice:hover:not(:disabled) {
    background: var(--sh-surface);
    border-color: var(--sh-heading);
  }

  svg {
    width: 28px; /* style-ok: icon size */
    height: 28px; /* style-ok: icon size */
    fill: none;
    stroke: var(--sh-heading);
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .title {
    font-size: var(--sh-text-md);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-heading);
  }

  .desc {
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
  }

  .footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-2);
  }

  .nav,
  .account {
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-2);
  }

  .nav {
    gap: var(--sh-space-4);
  }
</style>
