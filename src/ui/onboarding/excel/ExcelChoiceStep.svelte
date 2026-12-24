<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
{#if ctl.excelNote}
  <!-- PRD §7.3: the profile knows the tracker, but this computer never opened it. -->
  <p>
    Your tracker is the Excel file “{ctl.excelNote}”. Open it on this computer.
  </p>
{/if}
<div class="choices">
  <button
    type="button"
    class="choice"
    aria-labelledby="excel-choice-new-title"
    aria-describedby="excel-choice-new-desc"
    onclick={ctl.chooseExcelNew}
  >
    <svg viewBox="0 0 28 28" aria-hidden="true">
      <path d="M7 3h10l5 5v17H7z" />
      <path d="M17 3v5h5" />
      <path d="M14.5 13v7M11 16.5h7" />
    </svg>
    <span class="title" id="excel-choice-new-title">Create a new tracker</span>
    <span class="desc" id="excel-choice-new-desc">
      A new Excel file, set up and ready. Name and place come next.
    </span>
  </button>
  <button
    type="button"
    class="choice"
    aria-labelledby="excel-choice-existing-title"
    aria-describedby="excel-choice-existing-desc"
    disabled={ctl.picking}
    onclick={ctl.chooseExcelExisting}
  >
    <svg viewBox="0 0 28 28" aria-hidden="true">
      <path d="M7 3h10l5 5v17H7z" />
      <path d="M17 3v5h5" />
      <path d="M10.5 14h7M10.5 18h7M10.5 22h7" />
    </svg>
    <span class="title" id="excel-choice-existing-title">
      Open an existing tracker
    </span>
    <span class="desc" id="excel-choice-existing-desc">
      Pick an Excel file you already use.
    </span>
  </button>
</div>
<p>
  <strong>
    Don't edit this file in Excel while you use {PRODUCT_NAME}. Changes made in
    both at the same time can be lost.
  </strong>
</p>
<div class="footer">
  {#if ctl.canCancel}
    <button type="button" class="link" onclick={ctl.cancel}>Cancel</button>
  {:else}
    <span></span>
  {/if}
  <button type="button" onclick={ctl.back}>Back</button>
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
</style>
