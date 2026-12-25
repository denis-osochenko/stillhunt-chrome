<!-- Excel PRD §4.4: a file that cannot be a tracker; nothing was written. -->
<script lang="ts">
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p role="alert">{ctl.fileProblem}</p>
<div class="actions">
  <button class="primary" disabled={ctl.picking} onclick={ctl.pickAnother}>
    Pick another
  </button>
  <button disabled={ctl.picking} onclick={ctl.back}>Back</button>
</div>
