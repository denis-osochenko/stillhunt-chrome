<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import { previewAdditions, previewRows } from "../preview-text";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();

  const p = $derived(ctl.excel.preview);
  const additions = $derived(p ? previewAdditions(p) : "");
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
{#if p}
  <p class="muted">
    It doesn't look like a tracker yet. {PRODUCT_NAME} will add to the tab “{p.tab}”{additions
      ? `: ${additions}`
      : ""}. It has {previewRows(p)}; nothing is removed, and rows are then kept
    sorted by status and date.
  </p>
{/if}
<div class="actions">
  <button
    type="button"
    class="primary"
    disabled={ctl.excel.busy}
    onclick={ctl.excel.useFile}
  >
    Use this file
  </button>
  <button
    type="button"
    disabled={ctl.excel.busy}
    onclick={ctl.excel.pickAnother}
  >
    Pick another
  </button>
</div>
