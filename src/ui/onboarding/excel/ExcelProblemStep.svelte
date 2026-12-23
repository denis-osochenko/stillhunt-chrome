<script lang="ts">
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const access = $derived(ctl.excel.problem?.access ?? false);
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p role="alert">{ctl.excel.problem?.message ?? ""}</p>
<div class="actions">
  {#if access}
    <button
      type="button"
      class="primary"
      disabled={ctl.excel.busy}
      onclick={ctl.excel.retry}
    >
      Try again
    </button>
    <button
      type="button"
      disabled={ctl.excel.busy}
      onclick={ctl.excel.pickAnother}
    >
      Pick another
    </button>
  {:else}
    <button
      type="button"
      class="primary"
      disabled={ctl.excel.busy}
      onclick={ctl.excel.pickAnother}
    >
      Pick another
    </button>
    <button type="button" onclick={ctl.back}>Back</button>
  {/if}
</div>
