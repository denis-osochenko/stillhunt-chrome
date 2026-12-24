<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { siteNames } from "@/sites/catalog";
  import { focusOnMount } from "../shared/focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p class="muted">
  “{ctl.readOnly?.file.name ?? ""}” is view-only. {PRODUCT_NAME} can read it to show
  statuses on {siteNames()}, but can't add jobs, change settings, colour or sort
  it. Ask the owner for edit access to get those.
</p>
<div class="actions">
  <button class="primary" onclick={ctl.useReadOnly}>Use it read-only</button>
  <button onclick={ctl.pickAnother}>Pick another</button>
</div>
