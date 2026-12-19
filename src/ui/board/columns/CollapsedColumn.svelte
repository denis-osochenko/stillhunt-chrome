<!-- board HLD §7, PRD §5.3: the last column as a 48 px strip with its name and count. -->
<script lang="ts">
  import type { Column } from "../model";
  import { DRAG_MOTION_MS, growX, MOTION_MS, motionMs } from "../shared/motion";

  let {
    column,
    dragging,
    onexpand,
  }: { column: Column; dragging: boolean; onexpand(): void } = $props();
</script>

<button
  class="strip"
  aria-label="Expand {column.name}, {column.cards.length}"
  title="Expand {column.name}"
  onclick={onexpand}
  transition:growX={{
    duration: motionMs(dragging ? DRAG_MOTION_MS : MOTION_MS),
  }}
>
  <span class="n">{column.cards.length}</span>
  <span class="v">{column.name}</span>
</button>

<style>
  .strip {
    flex: 0 0 48px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sh-space-3);
    padding: var(--sh-space-3) 0;
    border: 0;
    border-radius: var(--sh-radius-lg);
    background: var(--col-bg);
    color: var(--sh-label);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-bold);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    min-height: 0;
  }
  .strip:hover:not(:disabled) {
    background: var(--sh-hover);
  }
  .n {
    color: var(--sh-muted);
  }
  .v {
    writing-mode: vertical-rl;
  }
</style>
