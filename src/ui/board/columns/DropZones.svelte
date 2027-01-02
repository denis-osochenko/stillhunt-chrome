<!-- board HLD §7, PRD §7.1: a column's drop zones during a drag, one per label in Statuses order, then one to name a new status (any-status HLD §3.6). -->
<script lang="ts">
  import StatusPill from "@/ui/kit/StatusPill.svelte";
  import type { Tone } from "@/tracker/tone";
  import { allowDrop } from "./drag";
  import type { Column } from "../model";

  interface Props {
    column: Column;
    ondrop(label: string): void;
    onnew(): void;
    toneOf?(label: string): Tone | null;
  }
  let { column, ondrop, onnew, toneOf }: Props = $props();

  let hot = $state<string | null>(null);
  let hotNew = $state(false);
</script>

<div class="zones">
  <div class="labels">
    {#each column.labels as label (label)}
      <button
        class={["zone", { hot: hot === label }]}
        aria-label={label}
        ondragover={(e) => {
          allowDrop(e);
          hot = label;
        }}
        ondragleave={() => {
          if (hot === label) hot = null;
        }}
        ondrop={(e) => {
          e.preventDefault();
          hot = null;
          ondrop(label);
        }}
        onclick={() => ondrop(label)}
      >
        <StatusPill {label} tone={toneOf?.(label) ?? null} />
      </button>
    {/each}
  </div>
  <button
    class={["zone", "new", { hot: hotNew }]}
    aria-label="+ New status"
    ondragover={(e) => {
      allowDrop(e);
      hotNew = true;
    }}
    ondragleave={() => (hotNew = false)}
    ondrop={(e) => {
      e.preventDefault();
      hotNew = false;
      onnew();
    }}
    onclick={onnew}
  >
    + New status
  </button>
</div>

<style>
  .zones {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    padding: 0 var(--sh-space-2) var(--sh-space-2);
  }
  /* Scrolls in a low window, so the zone for a new status below it stays in sight. */
  .labels {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    overflow-y: auto;
  }
  .zone {
    flex: 1;
    min-height: 44px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--sh-space-2);
    padding: var(--sh-space-3);
    border: 2px dashed var(--sh-field-line);
    border-radius: var(--sh-radius-lg);
    background: color-mix(in srgb, var(--sh-surface) 40%, transparent);
    color: var(--sh-label);
    font-weight: var(--sh-weight-semibold);
  }
  /* The pointer over the label is still over the zone: the highlight must not go off in between. */
  .zone > :global(*) {
    pointer-events: none;
  }
  /* Lower than the zones of the statuses, so it does not compete with them. */
  .zone.new {
    flex: none;
    height: 52px;
    background: transparent;
    font-size: var(--sh-text-sm);
  }
  .zone:not(.hot):hover:not(:disabled) {
    background: var(--sh-hover);
    border-color: var(--sh-heading);
  }
  .zone.hot {
    border-style: solid;
    border-color: var(--sh-heading);
    background: var(--sh-surface);
  }
</style>
