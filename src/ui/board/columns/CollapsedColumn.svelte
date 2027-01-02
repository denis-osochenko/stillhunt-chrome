<!-- board HLD §7, PRD §5.3: the last column as a 48 px strip with its name and count. During a drag it stays one, so no column moves under the pointer; over it, its drop zones open above the board. -->
<script lang="ts">
  import { fade } from "svelte/transition";
  import type { Column } from "../model";
  import { DRAG_MOTION_MS, motionMs } from "../shared/motion";
  import type { BoardController } from "../state/controller.svelte";
  import { dropsOn } from "./drop";
  import DropZones from "./DropZones.svelte";

  let {
    column,
    ctl,
    onexpand,
  }: { column: Column; ctl: BoardController; onexpand(): void } = $props();

  const drops = $derived(dropsOn(ctl, column));
  const dragging = $derived(ctl.drag !== null && column.dropTarget);
  let over = $state(false);
  const open = $derived(dragging && over);

  // The next drag starts with the strip closed, wherever this one ended.
  $effect(() => {
    if (!dragging) over = false;
  });

  function ondragleave(e: DragEvent & { currentTarget: HTMLElement }) {
    const to = e.relatedTarget;
    if (!(to instanceof Node && e.currentTarget.contains(to))) over = false;
  }
</script>

<div
  class="rail"
  data-col={column.id}
  role="presentation"
  ondragenter={() => (over = true)}
  {ondragleave}
>
  <button
    class={["strip", { target: dragging }]}
    aria-label="Expand {column.name}, {column.cards.length}"
    title="Expand {column.name}"
    onclick={onexpand}
  >
    <span class="n">{column.cards.length}</span>
    <span class="v">{column.name}</span>
  </button>
  {#if open}
    <!-- Fades in where it stands: sliding in from past the board's edge would make the board scroll. -->
    <section
      class="fly"
      aria-label={column.name}
      in:fade={{ duration: motionMs(DRAG_MOTION_MS) }}
    >
      <h2>{column.name}</h2>
      <DropZones {column} {...drops} />
    </section>
  {/if}
</div>

<style>
  .rail {
    position: relative;
    flex: 0 0 48px;
    display: flex;
    min-height: 0;
  }
  .strip {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sh-space-3);
    padding: var(--sh-space-3) 0;
    border: 2px solid transparent;
    border-radius: var(--sh-radius-lg);
    background: var(--col-bg);
    color: var(--sh-label);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-bold);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    min-height: 0;
  }
  .strip.target {
    border: 2px dashed var(--sh-field-line);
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
  .fly {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: 280px;
    display: flex;
    flex-direction: column;
    border-radius: var(--sh-radius-lg);
    background: var(--col-bg);
    box-shadow: var(--sh-shadow-pop);
  }
  h2 {
    margin: 0;
    padding: var(--sh-space-3) var(--sh-space-3) var(--sh-space-2);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-bold);
    letter-spacing: 0.02em;
    text-transform: uppercase;
    color: var(--sh-label);
  }
</style>
