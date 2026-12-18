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
  ↻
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
  ⚙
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
  .bar-btn.icon {
    padding: 0 var(--sh-space-3);
    border-color: transparent;
    font-size: var(--sh-text-md);
  }
  .add {
    background: var(--sh-paper);
    border-color: var(--sh-paper);
    color: var(--sh-ink);
    white-space: nowrap;
  }
</style>
