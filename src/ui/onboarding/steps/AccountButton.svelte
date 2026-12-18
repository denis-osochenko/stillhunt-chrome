<!-- A quiet link for a user who signed in with the wrong Google account and starts over. -->
<script lang="ts">
  import type { Onboarding } from "../controller.svelte";

  let { ctl, disabled = false }: { ctl: Onboarding; disabled?: boolean } =
    $props();
</script>

<button
  type="button"
  class="link"
  disabled={disabled || ctl.switchingAccount}
  onclick={ctl.switchAccount}
>
  Use another account
</button>
