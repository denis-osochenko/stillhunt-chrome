<!-- board HLD §7, PRD §5.1: search, date filter, status filter, Clear, count with load time and refresh, + Add job, settings. -->
<script lang="ts">
  import type { BoardController } from "../state/controller.svelte";
  import IconButton from "@/ui/kit/IconButton.svelte";
  import { goTo } from "@/ui/shared/app-view";
  import { isExcel } from "@/ui/shared/file-problem";
  import DateFilter from "./DateFilter.svelte";
  import StatusFilter from "./StatusFilter.svelte";
  import { countText } from "./count-text";

  let {
    ctl,
    filtered,
    onadd,
  }: { ctl: BoardController; filtered: boolean; onadd(): void } = $props();

  const snapshot = $derived(ctl.snapshot);
  const readOnly = $derived(snapshot?.readOnly === true);
  // PRD §8.2: "sheet" becomes "file" wherever the text speaks about the tracker.
  const reloadTip = $derived(
    isExcel(snapshot) ? "Reload from file" : "Reload from sheet",
  );
  const text = $derived(
    countText(ctl.board.visible, ctl.board.total, filtered, snapshot?.loadedAt),
  );
</script>

<span class="lead" aria-hidden="true"></span>
<div class="filters">
  <label class="search-wrap">
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" />
    </svg>
    <input
      class="bar-inset search"
      type="search"
      aria-label="Search jobs"
      placeholder="Search company, title, link, notes"
      value={ctl.view.query}
      oninput={(e) => ctl.setView({ query: e.currentTarget.value })}
    />
  </label>
  <DateFilter {ctl} />
  <StatusFilter {ctl} />
  {#if filtered}
    <button
      class="bar-quiet"
      onclick={() =>
        ctl.setView({ query: "", date: { kind: "any" }, statuses: [] })}
    >
      Clear
    </button>
  {/if}
  <span class="count">{text}</span>
</div>
<div class="end">
  {#if !readOnly}
    <button class="bar-solid" onclick={onadd}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M12 5v14M5 12h14" />
      </svg>
      Add job
    </button>
  {/if}
  <span class="divider" aria-hidden="true"></span>
  <span class="icons">
    <IconButton
      label="Refresh"
      tip={reloadTip}
      onclick={() => void ctl.refresh()}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M20 12a8 8 0 1 1-2.34-5.66" /><path d="M20 4v5h-5" />
      </svg>
    </IconButton>
    <IconButton label="Settings" onclick={() => goTo("settings")}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path
          d="M10.55 4.54L10.67 1.89L13.33 1.89L13.45 4.54A7.6 7.6 0 0 1 16.25 5.70L18.21 3.91L20.09 5.79L18.30 7.75A7.6 7.6 0 0 1 19.46 10.55L22.11 10.67L22.11 13.33L19.46 13.45A7.6 7.6 0 0 1 18.30 16.25L20.09 18.21L18.21 20.09L16.25 18.30A7.6 7.6 0 0 1 13.45 19.46L13.33 22.11L10.67 22.11L10.55 19.46A7.6 7.6 0 0 1 7.75 18.30L5.79 20.09L3.91 18.21L5.70 16.25A7.6 7.6 0 0 1 4.54 13.45L1.89 13.33L1.89 10.67L4.54 10.55A7.6 7.6 0 0 1 5.70 7.75L3.91 5.79L5.79 3.91L7.75 5.70A7.6 7.6 0 0 1 10.55 4.54Z"
        />
        <circle cx="12" cy="12" r="3" />
      </svg>
    </IconButton>
  </span>
</div>

<style>
  /* Three zones: equal flexible sides centre the filter group (board HLD §5.2). */
  .lead {
    flex: 1 1 0;
    min-width: 0;
  }
  /* One fixed width: the search absorbs Clear and the count, so the group never shifts. */
  .filters {
    flex: 0 1 1040px; /* style-ok: widest filter group */
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
  }
  .end {
    flex: 1 1 0;
    min-width: max-content;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sh-space-2);
  }
  .search-wrap {
    position: relative;
    display: flex;
    flex: 1 1 0;
    min-width: 220px; /* style-ok: smallest usable search field */
  }
  .search-wrap svg {
    position: absolute;
    left: var(--sh-space-3);
    top: 50%;
    width: 16px; /* style-ok: icon glyph size */
    height: 16px; /* style-ok: icon glyph size */
    transform: translateY(-50%);
    fill: none;
    stroke: var(--sh-bar-muted);
    stroke-width: 2;
    stroke-linecap: round;
    pointer-events: none;
  }
  input.search {
    width: 100%;
    padding: 0 var(--sh-space-3) 0
      calc(var(--sh-space-3) + var(--sh-space-4) + var(--sh-space-2));
  }
  input.search::placeholder {
    color: var(--sh-bar-muted);
    opacity: 1;
  }
  input.search[type="search"]:focus-visible {
    outline: none;
    box-shadow: none;
    border-color: var(--sh-bar-text);
    background: color-mix(in srgb, var(--sh-bar-text) 12%, transparent);
  }
  .count {
    color: var(--sh-bar-muted);
    font-size: var(--sh-text-sm);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    margin-left: var(--sh-space-2);
  }
  .divider {
    width: 1px; /* style-ok: hairline divider */
    height: 24px; /* style-ok: divider height */
    margin: 0 var(--sh-space-1);
    background: var(--sh-bar-line);
  }
  .icons {
    display: flex;
    gap: var(--sh-space-1);
  }
</style>
