<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { focusOnMount } from "../shared/focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p class="muted">
  “{ctl.readOnly?.file.name ?? ""}” is view-only and has no Company and Title
  columns, so {PRODUCT_NAME} can't use it. Ask the owner for edit access, or pick
  another spreadsheet.
</p>
<div class="actions">
  <button class="primary" disabled={ctl.picking} onclick={ctl.pickAnother}>
    Pick another
  </button>
  <button onclick={ctl.back}>Back</button>
</div>
