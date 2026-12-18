<!-- Under the step-2 actions: lets a user who signed in with the wrong Google account start over. -->
<script lang="ts">
  import type { Onboarding } from "../controller.svelte";

  let { ctl, disabled = false }: { ctl: Onboarding; disabled?: boolean } =
    $props();
</script>

<p class="account">
  <span class="muted">Signed in with Google.</span>
  <button
    type="button"
    class="quiet"
    disabled={disabled || ctl.switchingAccount}
    onclick={ctl.switchAccount}
  >
    Use another account
  </button>
</p>

<style>
  .account {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sh-space-2);
    font-size: var(--sh-text-sm);
  }
</style>
