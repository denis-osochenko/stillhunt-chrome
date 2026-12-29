<!-- board HLD §7: one message at a time, with Undo for a move; always mounted, so it is the polite live region of every move outcome. -->
<script lang="ts">
  import { isFile } from "@/ui/shared/file-state";
  import type { BoardController } from "./state/controller.svelte";

  let { ctl }: { ctl: BoardController } = $props();
  const toast = $derived(ctl.toast);
  // A file that cannot be used makes the board read-only: nothing to undo there.
  const locked = $derived(
    isFile(ctl.snapshot ?? null) && ctl.snapshot?.readOnly === true,
  );
</script>

<div class="toasts" role="status" aria-live="polite">
  {#if toast}
    <div class="toast">
      <span>{toast.text}</span>
      <span class="acts">
        {#if toast.undo && !locked}
          <button class="undo" onclick={() => void ctl.undo()}>Undo</button>
        {/if}
        <button
          class="x"
          aria-label="Dismiss"
          title="Dismiss"
          onclick={() => ctl.dismiss(toast.id)}
        >
          ×
        </button>
      </span>
    </div>
  {/if}
</div>

<style>
  .toasts {
    position: fixed;
    left: 50%;
    bottom: var(--sh-space-5);
    transform: translateX(-50%);
    z-index: var(--sh-z-top);
  }
  .toast {
    display: flex;
    align-items: center;
    gap: var(--sh-space-4);
    padding: var(--sh-space-3) var(--sh-space-4);
    border-radius: var(--sh-radius-lg);
    background: var(--sh-ink);
    color: var(--sh-paper);
    font-size: var(--sh-text-sm);
    box-shadow: var(--sh-shadow-pop);
  }
  :global(:root[data-theme="dark"]) .toast {
    background: var(--sh-heading);
    color: var(--sh-night);
  }
  .acts {
    display: flex;
    align-items: center;
    gap: var(--sh-space-5);
  }
  .toast button {
    min-height: 0;
    padding: var(--sh-space-1) var(--sh-space-2);
    background: transparent;
    border-color: transparent;
    color: inherit;
  }
  .undo {
    text-decoration: underline;
  }
</style>
