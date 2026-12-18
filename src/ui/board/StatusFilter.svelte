<!-- board HLD §7: the status filter button and its popover, placed and closed like DateFilter. -->
<script lang="ts">
  import { fold } from "../../tracker/keys";
  import { toneFromColour } from "../../tracker/tone";
  import { toneStyle } from "../kit/tone-style";
  import type { BoardController } from "./controller.svelte";
  import { claimEscape } from "./panel-logic";
  import { statusFilterLabel, statusOptions } from "./model";

  let { ctl }: { ctl: BoardController } = $props();

  let open = $state(false);
  let button = $state<HTMLButtonElement>();
  let pop = $state<HTMLDivElement>();
  let at = $state({ top: 0, left: 0 });

  const selected = $derived(ctl.view.statuses);
  const schema = $derived(ctl.snapshot?.schema ?? null);
  const groups = $derived.by(() => {
    if (schema === null) return [];
    const hasNone = ctl.board.columns.some((c) => c.id === "");
    return statusOptions(
      schema,
      ctl.snapshot?.unknownLabels ?? [],
      hasNone,
      selected,
    ).map((g) => ({
      ...g,
      tone: toneFromColour(g.color),
    }));
  });

  const has = (label: string) => selected.some((s) => fold(s) === fold(label));

  function toggle() {
    if (!open && button) {
      const r = button.getBoundingClientRect();
      at = { top: r.bottom + 6, left: Math.max(8, r.left) };
    }
    open = !open;
  }

  function close(refocus = false) {
    open = false;
    if (refocus) button?.focus();
  }

  function flip(label: string) {
    ctl.setView({
      statuses: has(label)
        ? selected.filter((s) => fold(s) !== fold(label))
        : [...selected, label],
    });
  }

  function outside(e: MouseEvent) {
    const n = e.target as Node;
    if (open && !pop?.contains(n) && !button?.contains(n)) close();
  }
</script>

<svelte:window
  onclick={outside}
  onkeydown={(e) => {
    if (open && e.key === "Escape") {
      claimEscape(e); // one Esc closes one layer: the panel yields
      close(true);
    }
  }}
/>

<button
  bind:this={button}
  class="bar-inset chip"
  class:on={selected.length > 0}
  aria-haspopup="dialog"
  aria-expanded={open}
  onclick={toggle}
>
  {#if selected.length > 0}<span class="mark" aria-hidden="true"></span>{/if}
  {statusFilterLabel(selected)}
  <span aria-hidden="true">▾</span>
</button>

{#if open}
  <div
    class="pop"
    role="dialog"
    aria-label="Status filter"
    bind:this={pop}
    style:top="{at.top}px"
    style:left="{at.left}px"
  >
    {#each groups as g, i (`${g.kind}:${g.group}`)}
      <div class="group" id="status-group-{i}">{g.group}</div>
      <div role="group" aria-labelledby="status-group-{i}">
        {#each g.labels as l (l)}
          <label class="opt">
            <input type="checkbox" checked={has(l)} onchange={() => flip(l)} />
            {#if g.kind === "category"}
              <span class="sh-dot" aria-hidden="true" style={toneStyle(g.tone)}
              ></span>
            {/if}
            <span>{l === "" ? "No status" : l}</span>
          </label>
        {/each}
      </div>
    {:else}
      <div class="group">No statuses</div>
    {/each}
  </div>
{/if}

<style>
  /* Same bar-inset look as the date button; active changes colour only, never size. */
  button.chip {
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-2);
    padding: 0 var(--sh-space-3);
  }
  button.chip.on,
  button.chip.on:hover:not(:disabled) {
    background: color-mix(in srgb, var(--sh-bar-text) 14%, transparent);
    border-color: var(--sh-bar-text);
  }
  .mark {
    width: 6px; /* style-ok: active-filter dot */
    height: 6px; /* style-ok: active-filter dot */
    border-radius: 50%;
    background: var(--sh-bar-text);
  }
  .pop {
    position: fixed;
    z-index: var(--sh-z-popover);
    width: 260px; /* style-ok: popover width */
    max-height: 70vh;
    overflow-y: auto;
    padding: var(--sh-space-4);
    background: var(--sh-surface);
    color: var(--sh-text);
    border: 1px solid var(--sh-line);
    border-radius: var(--sh-radius-lg);
    box-shadow: var(--sh-shadow-pop);
    font-size: var(--sh-text-sm);
  }
  .opt {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
    min-height: 32px;
    padding: 0 var(--sh-space-2);
    border-radius: var(--sh-radius);
    cursor: pointer;
  }
  .opt:hover {
    background: var(--sh-hover);
  }
  .group {
    margin: var(--sh-space-3) 0 var(--sh-space-1);
    padding: 0 var(--sh-space-2);
    color: var(--sh-muted);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-bold);
    text-transform: uppercase;
  }
  .group:first-child {
    margin-top: 0;
  }
</style>
