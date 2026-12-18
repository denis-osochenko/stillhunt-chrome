<!-- board HLD §7, PRD §8.2: the date filter button and its popover. -->
<script lang="ts">
  import { resolveStaleDays } from "../../tracker/settings";
  import type { BoardController } from "./controller.svelte";
  import { claimEscape } from "./panel-logic";
  import {
    buildBoard,
    filterLabel,
    rangeLabel,
    rangeOf,
    type DateFilter,
    type Preset,
  } from "./model";
  import { PRESETS } from "./model/types";

  let { ctl }: { ctl: BoardController } = $props();

  /** Labels are UI text; the tuple order and completeness are proven by the types. */
  const LABELS: Record<Exclude<Preset, "custom">, string> = {
    today: "Today",
    last7: "Last 7 days",
    last14: "Last 14 days",
    last30: "Last 30 days",
    last90: "Last 90 days",
    thisMonth: "This month",
    lastMonth: "Last month",
  };

  const PRESET_ITEMS: { id: Exclude<Preset, "custom">; name: string }[] =
    PRESETS.filter((p): p is Exclude<Preset, "custom"> => p !== "custom").map(
      (id) => ({ id, name: LABELS[id] }),
    );

  let open = $state(false);
  let button = $state<HTMLButtonElement>();
  let pop = $state<HTMLDivElement>();
  let at = $state({ top: 0, left: 0 });
  let chosen = $state<"added" | "updated">("updated");
  let from = $state("");
  let to = $state("");

  const date = $derived(ctl.view.date);
  const today = $derived(ctl.today);
  const staleDays = $derived(
    resolveStaleDays(ctl.snapshot?.schema ?? null).days,
  );
  const label = $derived(filterLabel(date, staleDays, today));
  const staleCount = $derived(
    open && ctl.snapshot !== null
      ? buildBoard(
          ctl.snapshot,
          { ...ctl.view, date: { kind: "stale" } },
          today,
        ).visible
      : 0,
  );
  const preset = $derived(date.kind === "range" ? date.preset : null);

  function toggle() {
    if (!open && button) {
      const r = button.getBoundingClientRect();
      at = { top: r.bottom + 6, left: Math.max(8, r.left) };
      if (date.kind === "range") {
        chosen = date.field;
        from = date.from ?? "";
        to = date.to ?? "";
      } else chosen = "updated";
    }
    open = !open;
  }

  function close(refocus = false) {
    open = false;
    if (refocus) button?.focus();
  }

  function set(next: DateFilter) {
    ctl.setView({ date: next });
  }

  function pick(p: Preset) {
    set({
      kind: "range",
      field: chosen,
      preset: p,
      ...(p === "custom" && from !== "" ? { from } : {}),
      ...(p === "custom" && to !== "" ? { to } : {}),
    });
  }

  function field(f: "added" | "updated") {
    chosen = f;
    if (date.kind === "range") set({ ...date, field: f });
    else if (date.kind === "stale") set({ kind: "any" });
  }

  function custom() {
    if (from !== "" && to !== "")
      set({ kind: "range", field: chosen, preset: "custom", from, to });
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
  class:on={date.kind !== "any"}
  aria-haspopup="dialog"
  aria-expanded={open}
  onclick={toggle}
>
  {#if date.kind !== "any"}<span class="dot" aria-hidden="true"></span>{/if}
  {label}
  <span aria-hidden="true">▾</span>
</button>

{#if open}
  <div
    class="pop"
    role="dialog"
    aria-label="Date filter"
    bind:this={pop}
    style:top="{at.top}px"
    style:left="{at.left}px"
  >
    <div class="seg" role="group" aria-label="Which date">
      <button
        class:sel={chosen === "added"}
        aria-pressed={chosen === "added"}
        onclick={() => field("added")}
      >
        Added on
      </button>
      <button
        class:sel={chosen === "updated"}
        aria-pressed={chosen === "updated"}
        onclick={() => field("updated")}
      >
        Updated on
      </button>
    </div>
    <div class="opts" role="group" aria-label="Range">
      <button
        class="opt"
        class:sel={date.kind === "any"}
        aria-pressed={date.kind === "any"}
        onclick={() => set({ kind: "any" })}
      >
        Any date
      </button>
      {#each PRESET_ITEMS as p (p.id)}
        {@const r = rangeOf(p.id, today)}
        <button
          class="opt"
          class:sel={preset === p.id}
          aria-pressed={preset === p.id}
          onclick={() => pick(p.id)}
        >
          <span>{p.name}</span>{#if r}<span class="rng">
              {rangeLabel(r)}
            </span>{/if}
        </button>
      {/each}
      <button
        class="opt"
        class:sel={preset === "custom"}
        aria-pressed={preset === "custom"}
        onclick={() => pick("custom")}
      >
        Custom range
      </button>
    </div>
    {#if preset === "custom"}
      <div class="custom">
        <input
          type="date"
          aria-label="From"
          bind:value={from}
          onchange={custom}
        />
        <span>to</span>
        <input type="date" aria-label="To" bind:value={to} onchange={custom} />
      </div>
    {/if}
    {#if chosen === "updated"}
      <div class="group">No change for</div>
      <button
        class="opt"
        class:sel={date.kind === "stale"}
        aria-pressed={date.kind === "stale"}
        onclick={() => set({ kind: "stale" })}
      >
        <span>⚠ {staleDays}+ days · stale</span><span class="rng">
          {staleCount}
        </span>
      </button>
    {/if}
  </div>
{/if}

<style>
  /* Shares the bar-inset look; active changes colour only, never size, so it cannot jump. */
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
  .dot {
    width: 6px; /* style-ok: active-filter dot */
    height: 6px; /* style-ok: active-filter dot */
    border-radius: 50%;
    background: var(--sh-bar-text);
  }
  .pop {
    position: fixed;
    z-index: var(--sh-z-popover);
    width: 360px;
    padding: var(--sh-space-4);
    background: var(--sh-surface);
    color: var(--sh-text);
    border: 1px solid var(--sh-line);
    border-radius: var(--sh-radius-lg);
    box-shadow: var(--sh-shadow-pop);
    font-size: var(--sh-text-sm);
  }
  .seg {
    display: flex;
    margin-bottom: var(--sh-space-3);
  }
  .seg button {
    flex: 1;
    margin-left: 0;
  }
  .seg button + button {
    margin-left: -1px; /* style-ok: the joined halves share one border */
  }
  .seg button:first-child {
    border-radius: var(--sh-radius) 0 0 var(--sh-radius);
  }
  .seg button:last-child {
    border-radius: 0 var(--sh-radius) var(--sh-radius) 0;
  }
  .sel {
    background: var(--sh-hover);
    font-weight: var(--sh-weight-bold);
  }
  .seg .sel {
    background: var(--sh-primary-bg);
    color: var(--sh-primary-text);
  }
  .opts {
    display: flex;
    flex-direction: column;
  }
  .opt {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-3);
    width: 100%;
    min-height: 32px;
    margin-left: 0;
    border-color: transparent;
    background: transparent;
    text-align: left;
    font-weight: var(--sh-weight-regular);
  }
  .opt:hover:not(:disabled) {
    border-color: transparent;
    background: var(--sh-hover);
  }
  .opt.sel {
    background: var(--sh-hover);
    font-weight: var(--sh-weight-bold);
  }
  .rng {
    color: var(--sh-muted);
    font-weight: var(--sh-weight-regular);
    font-size: var(--sh-text-xs);
  }
  .group {
    margin: var(--sh-space-3) 0 var(--sh-space-1);
    padding: 0 var(--sh-space-4);
    color: var(--sh-muted);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-bold);
    text-transform: uppercase;
  }
  .custom {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: var(--sh-space-2);
    margin-top: var(--sh-space-2);
  }
</style>
