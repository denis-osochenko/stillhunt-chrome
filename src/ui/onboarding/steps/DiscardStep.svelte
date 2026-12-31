<script lang="ts">
  import { focusOnMount } from "@/ui/storage/focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" {@attach focusOnMount}>{ctl.heading}</h2>
<p class="muted">
  Some changes have not been saved to your current tracker yet. Switching now
  drops them.
</p>
<div class="actions">
  <button class="primary" onclick={ctl.keepPending}>Keep them</button>
  <button onclick={ctl.discardAndContinue}>Discard and continue</button>
</div>
