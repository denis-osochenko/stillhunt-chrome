<script lang="ts">
  import { focusOnMount } from "@/ui/storage/focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" {@attach focusOnMount}>{ctl.heading}</h2>
<p role="alert">{ctl.error?.copy.message}</p>
{#if ctl.error?.copy.detail}
  <details class="muted">
    <summary>Details</summary>
    <p>{ctl.error.copy.detail}</p>
  </details>
{/if}
<div class="actions">
  <button class="primary" onclick={ctl.retry}>Try again</button>
  <button onclick={ctl.back}>Back</button>
</div>
