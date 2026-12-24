<!-- Excel PRD §7.1, §7.2: why an Excel tracker is read-only, with Allow or Set up again. Shows nothing when all is well. -->
<script lang="ts">
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import { getServices } from "@/ui/shared/services";
  import { EVERY_VISIT_HINT, fileState } from "./text";

  type Props = {
    snapshot: TrackerSnapshot | null;
    /** Opens set-up at the storage choice. */
    onsetup?: () => void;
    /** A full-width line under a header instead of a box. */
    line?: boolean;
  };
  let { snapshot, onsetup, line = false }: Props = $props();
  const { files, rpc } = getServices();

  const shown = $derived(fileState(snapshot));
  let asking = $state(false);
  let hint = $state(false);

  /** requestAccess must be the click's first call: Chrome needs its user activation. */
  async function allow() {
    const id = snapshot?.source?.id;
    if (asking || id === undefined) return;
    asking = true;
    try {
      await files.requestAccess(id, () => (hint = true));
      await rpc("tracker.refresh", undefined);
    } catch {
      /* the notice stays */
    } finally {
      asking = false;
    }
  }
</script>

{#if shown}
  <div class="sh-notice" class:line role="status">
    <span>
      {shown.text}
      {#if shown.kind === "access" && hint}{EVERY_VISIT_HINT}{/if}
    </span>
    {#if shown.kind === "access"}
      <button type="button" disabled={asking} onclick={allow}>Allow</button>
    {:else if onsetup}
      <button type="button" class="link" onclick={onsetup}>Set up again</button>
    {/if}
  </div>
{/if}

<style>
  .sh-notice {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
  }
  .line {
    flex: none;
    border-radius: 0;
    border-width: 0 0 1px;
    padding: var(--sh-space-2) var(--sh-space-4);
    font-size: var(--sh-text-sm);
  }
  span {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  button {
    flex: none;
    min-height: 32px;
  }
</style>
