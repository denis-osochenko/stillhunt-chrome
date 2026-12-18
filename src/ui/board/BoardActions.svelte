<!-- board HLD §7, PRD §5.1: search, date filter, Clear, count with load time and refresh, + Add job, settings. -->
<script lang="ts">
  import type { BoardController } from "./controller.svelte";
  import DateFilter from "./DateFilter.svelte";
  import { countText } from "./format";

  let {
    ctl,
    filtered,
    onadd,
  }: { ctl: BoardController; filtered: boolean; onadd(): void } = $props();

  const snapshot = $derived(ctl.snapshot);
  const readOnly = $derived(snapshot?.readOnly === true);
  const text = $derived(
    countText(ctl.board.visible, ctl.board.total, filtered, snapshot?.loadedAt),
  );
</script>

<input
  class="search"
  type="search"
  aria-label="Search jobs"
  placeholder="Search jobs"
  value={ctl.view.query}
  oninput={(e) => ctl.setView({ query: e.currentTarget.value })}
/>
<DateFilter {ctl} />
{#if filtered}
  <button
    class="bar-btn"
    onclick={() => ctl.setView({ query: "", date: { kind: "any" } })}
  >
    Clear
  </button>
{/if}
<span class="count">{text}</span>
<button
  class="bar-btn icon"
  aria-label="Refresh"
  title="Refresh"
  onclick={() => void ctl.refresh()}
>
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M20 12a8 8 0 1 1-2.34-5.66" /><path d="M20 4v5h-5" />
  </svg>
</button>
{#if !readOnly}
  <button class="add" onclick={onadd}>+ Add job</button>
{/if}
<button
  class="bar-btn icon"
  aria-label="Settings"
  title="Settings"
  onclick={() => (location.hash = "#settings")}
>
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <circle cx="12" cy="12" r="3" /><circle cx="12" cy="12" r="6.5" /><path
      d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.28 5.28l2.12 2.12M16.6 16.6l2.12 2.12M5.28 18.72l2.12-2.12M16.6 7.4l2.12-2.12"
    />
  </svg>
</button>

<style>
  .search {
    flex: 1;
    min-width: 220px;
    width: auto;
  }
  .count {
    color: var(--sh-bar-muted);
    font-size: var(--sh-text-sm);
    white-space: nowrap;
  }
  .bar-btn {
    background: transparent;
    border-color: var(--sh-bar-line);
    color: var(--sh-bar-text);
    white-space: nowrap;
  }
  /* base.css's page hover (translucent fill, dark border) is invisible on the bar. */
  .bar-btn:hover:not(:disabled) {
    background: var(--sh-bar-line);
    border-color: var(--sh-bar-text);
  }
  .bar-btn.icon {
    display: grid;
    place-items: center;
    width: var(--sh-control);
    padding: 0;
    border-color: transparent;
  }
  .bar-btn.icon svg {
    width: 24px;
    height: 24px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .add {
    background: var(--sh-paper);
    border-color: var(--sh-paper);
    color: var(--sh-ink);
    white-space: nowrap;
  }
  .add:hover:not(:disabled) {
    background: color-mix(in srgb, var(--sh-paper) 85%, var(--sh-bar));
    border-color: color-mix(in srgb, var(--sh-paper) 85%, var(--sh-bar));
  }
</style>
