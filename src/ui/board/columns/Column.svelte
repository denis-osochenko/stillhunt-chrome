<!-- board HLD §7, PRD §5.3: a column with its header, scrolling list and, while dragging, its drop zones. A dropped card waiting for a new status is named in the list (any-status HLD §3.6). -->
<script lang="ts">
  import Card from "./Card.svelte";
  import type { BoardController } from "../state/controller.svelte";
  import DropZones from "./DropZones.svelte";
  import NamingCard from "./NamingCard.svelte";
  import { labelTone, type Column } from "../model";
  import { DRAG_MOTION_MS, growX, MOTION_MS, motionMs } from "../shared/motion";

  let {
    column,
    ctl,
    filtered,
  }: { column: Column; ctl: BoardController; filtered: boolean } = $props();

  const dragging = $derived(ctl.drag !== null && column.dropTarget);
  const collapsible = $derived(column.last && ctl.view.lastExpanded);

  function toneOf(label: string) {
    const schema = ctl.schema;
    return schema ? labelTone(schema, label) : null;
  }

  function drop(label: string) {
    const d = ctl.drag;
    ctl.drag = null;
    if (d !== null) void ctl.move(d.key, label);
  }

  function dropNew() {
    const d = ctl.drag;
    ctl.drag = null;
    if (d !== null) ctl.startNaming(d.key, column.name);
  }
</script>

<section
  class="col"
  aria-label={column.name}
  transition:growX={{
    duration: motionMs(ctl.drag !== null ? DRAG_MOTION_MS : MOTION_MS),
  }}
>
  <header>
    <span
      class={["sq", { empty: column.color === null }]}
      style:background={column.color ?? undefined}
      aria-hidden="true"
    ></span>
    <h2>{column.name}</h2>
    <span class="n">{column.cards.length}</span>
    {#if collapsible}
      <button
        class="fold"
        aria-label="Collapse {column.name}"
        title="Collapse {column.name}"
        onclick={() => ctl.setView({ lastExpanded: false })}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>
    {/if}
  </header>
  {#if dragging}
    <DropZones {column} ondrop={drop} onnew={dropNew} {toneOf} />
  {/if}
  <!-- Stays mounted (hidden) during a drag: a source card leaving the DOM can cancel the drag (board HLD §7). -->
  <div class={["list", { away: dragging }]}>
    <!-- The named card is kept by its job alone: a new snapshot must not recreate its text box. -->
    {#each column.cards as card (card.naming ? `\n${card.key}` : card.id)}
      {#if card.naming}
        <NamingCard {card} {column} {ctl} />
      {:else}
        <Card {card} {ctl} />
      {/if}
    {:else}
      <p class="none">{filtered ? "No matches" : "No jobs"}</p>
    {/each}
  </div>
</section>

<style>
  .col {
    flex: 1 1 0;
    min-width: 190px;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--col-bg);
    border-radius: var(--sh-radius-lg);
  }
  header {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
    padding: var(--sh-space-3) var(--sh-space-3) var(--sh-space-1);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-bold);
    letter-spacing: 0.02em;
    text-transform: uppercase;
    color: var(--sh-label);
  }
  h2 {
    margin: 0;
    font-size: inherit;
  }
  .sq {
    width: 12px;
    height: 12px;
    flex: none;
    border-radius: var(--sh-radius-sm);
    border: 1px solid var(--sh-field-line);
  }
  .sq.empty {
    background: transparent;
  }
  .n {
    color: var(--sh-muted);
    font-weight: var(--sh-weight-semibold);
  }
  .fold {
    margin-left: auto;
    /* 28px button in a 20px row: overhang the padding instead of growing the header. */
    margin-block: calc(-1 * var(--sh-space-1));
    display: grid;
    place-items: center;
    width: 28px;
    min-height: 28px;
    padding: 0;
    border-color: transparent;
    background: transparent;
  }
  .fold:hover:not(:disabled) {
    background: var(--sh-hover);
    border-color: var(--sh-heading);
  }
  .fold svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    /* Room for the first card's selection ring and flash halo, which the scroller would clip. */
    padding: var(--sh-space-1) var(--sh-space-2) var(--sh-space-2);
  }
  .list.away {
    display: none;
  }
  .none {
    margin: var(--sh-space-3);
    color: var(--sh-muted);
    font-size: var(--sh-text-sm);
  }
</style>
