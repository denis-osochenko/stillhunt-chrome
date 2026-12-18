<!-- Last in the step-2 actions row: a user who signed in with the wrong Google account starts over. -->
<script lang="ts">
  import type { Onboarding } from "../controller.svelte";

  let { ctl, disabled = false }: { ctl: Onboarding; disabled?: boolean } =
    $props();
</script>

<button
  type="button"
  class="danger"
  disabled={disabled || ctl.switchingAccount}
  onclick={ctl.switchAccount}
>
  Use another account
</button>
