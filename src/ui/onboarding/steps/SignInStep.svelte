<script lang="ts">
  import { PRODUCT_NAME } from "../../../config";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p class="lead">
  Your job tracker is a Google Sheet in your own Drive. {PRODUCT_NAME} can open only
  the spreadsheets it creates or you pick.
</p>
<div class="actions">
  <button class="primary" disabled={ctl.signingIn} onclick={ctl.signIn}
    >Sign in with Google</button
  >
  {#if ctl.canCancel}<button onclick={ctl.cancel}>Cancel</button>{/if}
</div>

<style>
  .lead {
    font-size: 1.05rem;
    color: var(--sh-text);
  }
</style>
