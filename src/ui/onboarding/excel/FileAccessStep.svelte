<!-- excel PRD §4.4: Chrome's permission to change the picked file was refused. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p role="alert">
  {PRODUCT_NAME} needs to change this file to keep your tracker.
</p>
<div class="actions">
  <button class="primary" onclick={ctl.allowAccess}>Try again</button>
  <button onclick={ctl.pickAnother}>Pick another</button>
  <button onclick={ctl.back}>Back</button>
</div>
