<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
{#if ctl.storedFile}
  <p role="status">
    Your tracker is the Excel file “{ctl.storedFile.name}”. Open it on this
    computer.
  </p>
{/if}
{#if ctl.switching}
  <p class="muted">
    This changes the tracker on every computer that uses this Chrome profile.
  </p>
{/if}
<div class="choices">
  <button
    type="button"
    class="choice"
    aria-labelledby="excel-new-title"
    aria-describedby="excel-new-desc"
    disabled={ctl.excel.busy}
    onclick={ctl.excel.chooseNew}
  >
    <span class="title" id="excel-new-title">Create a new tracker</span>
    <span class="desc" id="excel-new-desc">
      A new Excel file, set up and ready. Name and place come next.
    </span>
  </button>
  <button
    type="button"
    class="choice"
    aria-labelledby="excel-open-title"
    aria-describedby="excel-open-desc"
    disabled={ctl.excel.busy}
    onclick={ctl.excel.chooseExisting}
  >
    <span class="title" id="excel-open-title">Open an existing tracker</span>
    <span class="desc" id="excel-open-desc">
      Pick an Excel file you already use.
    </span>
  </button>
</div>
<p class="warning">
  <strong>
    Don't edit this file in Excel while you use {PRODUCT_NAME}. Changes made in
    both at the same time can be lost.
  </strong>
</p>
<div class="actions">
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

  .title {
    font-size: var(--sh-text-md);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-heading);
  }

  .desc {
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
  }

  .warning {
    font-size: var(--sh-text-sm);
  }
</style>
