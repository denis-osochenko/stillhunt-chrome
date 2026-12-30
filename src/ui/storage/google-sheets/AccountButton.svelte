<!-- A quiet link for a user who signed in with the wrong Google account and starts over. -->
<script lang="ts">
  import type { GoogleFlow } from "./flow.svelte";

  let { flow, disabled = false }: { flow: GoogleFlow; disabled?: boolean } =
    $props();
</script>

<button
  type="button"
  class="link"
  disabled={disabled || flow.switchingAccount}
  onclick={flow.switchAccount}
>
  Use another account
</button>
