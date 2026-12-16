<script lang="ts">
  import { PRODUCT_NAME } from "../../../config";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";
  import { LINKEDIN_TERMS_NOTE } from "../terms";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<p class="lead">
  Sign in with Google so {PRODUCT_NAME} can create or open a spreadsheet.
</p>
<div class="actions">
  <button class="primary" disabled={ctl.signingIn} onclick={ctl.signIn}
    >Sign in with Google</button
  >
  {#if ctl.canCancel}<button onclick={ctl.cancel}>Cancel</button>{/if}
</div>
<p class="muted terms">{LINKEDIN_TERMS_NOTE}</p>

<style>
  .lead {
    font-size: 1.05rem;
    color: var(--sh-text);
  }

  .terms {
    margin-top: 24px;
  }
</style>
