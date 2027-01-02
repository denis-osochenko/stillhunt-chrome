<!-- board HLD §7: one message at a time, with Undo for a move; always mounted, so it is the polite live region of every move outcome. -->
<script lang="ts">
  import type { BoardController } from "./state/controller.svelte";

  let { ctl }: { ctl: BoardController } = $props();
  const toast = $derived(ctl.toast);
</script>

<!-- Out of the way during a drag: it lies over the lowest drop zones, and would take the drop (any-status PRD §4.3). -->
<div
  class={["toasts", { away: ctl.drag !== null }]}
  role="status"
  aria-live="polite"
>
  {#if toast}
    <div class="toast">
      <span>{toast.text}</span>
      <span class="acts">
        {#if toast.undo}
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
    width: max-content;
    max-width: calc(100vw - 2 * var(--sh-space-5));
    z-index: var(--sh-z-top);
  }
  .away {
    opacity: 0;
    pointer-events: none;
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
  /* A long name without spaces must not push Undo out of the window. */
  .toast > span:first-child {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .acts {
    flex: none;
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
