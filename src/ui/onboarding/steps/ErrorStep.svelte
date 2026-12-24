<script lang="ts">
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p role="alert">{ctl.error?.copy.message}</p>
{#if ctl.error?.copy.detail}
  <details class="muted">
    <summary>Details</summary>
    <p>{ctl.error.copy.detail}</p>
  </details>
{/if}
<div class="actions">
  {#if ctl.error?.pickAnother}
    <button class="primary" onclick={ctl.pickAnother}>Pick another</button>
  {:else}
    <button class="primary" onclick={ctl.retry}>Try again</button>
  {/if}
  <button onclick={ctl.back}>Back</button>
</div>
