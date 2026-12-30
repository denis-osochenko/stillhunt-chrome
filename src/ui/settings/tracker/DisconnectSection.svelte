<!-- excel-storage PRD §6: what the Account section is for a tracker with no account. -->
<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import Section from "@/ui/kit/Section.svelte";
  import { describeError } from "@/ui/shared/error-text";
  import { getServices } from "@/ui/shared/services";

  type Props = {
    /** Another button on the page is working. */
    disabled?: boolean;
    /** Gets the worker's new snapshot, of no tracker. */
    onDisconnected?: (s: TrackerSnapshot) => void;
  };
  let { disabled = false, onDisconnected }: Props = $props();
  const { rpc } = getServices();

  let busy = $state(false);
  let problem = $state("");

  async function disconnect() {
    busy = true;
    problem = "";
    try {
      onDisconnected?.(await rpc("tracker.disconnect", undefined));
    } catch (e) {
      problem = describeError(e).message;
    } finally {
      busy = false;
    }
  }
</script>

<Section
  title="Disconnect"
  description="{PRODUCT_NAME} forgets this file. The file itself is not changed."
>
  <button class="danger" disabled={busy || disabled} onclick={disconnect}>
    Disconnect
  </button>
  <p role="alert">{problem}</p>
</Section>

<style>
  p {
    margin: 0;
  }
</style>
