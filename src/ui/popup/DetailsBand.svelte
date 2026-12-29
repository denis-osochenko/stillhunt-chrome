<!-- my-details PRD §5.1, §5.2: the pine band at the foot of the popup; a click on a detail copies it. -->
<script lang="ts">
  import type { Detail } from "@/tracker/details";
  import type { Band } from "./controller.svelte";
  import type { CopyOutcome } from "./copy-details.svelte";

  let {
    band,
    outcome,
    text,
    oncopy,
    onopen,
  }: {
    band: Band;
    outcome: CopyOutcome | null;
    /** The outcome in words, "" at rest. */
    text: string;
    oncopy: (d: Detail) => void;
    onopen: () => void;
  } = $props();
</script>

<section class="details" aria-labelledby="pd-heading">
  {#if band.action === "add"}
    <div class="empty">
      <div>
        <h2 id="pd-heading">My details</h2>
        <p>Save what you paste often.</p>
      </div>
      <button type="button" class="bar-inset small" onclick={() => onopen()}>
        Add
      </button>
    </div>
  {:else}
    <div class="head">
      <h2 id="pd-heading">My details</h2>
      <!-- Not a live region: the popup's single one announces the outcome. -->
      {#if text !== ""}
        <span class="outcome">{text}</span>
      {:else if band.action === "edit"}
        <button type="button" class="edit" onclick={() => onopen()}>
          Edit
        </button>
      {/if}
    </div>
    <div class="list">
      {#each band.details as d (d.name)}
        {@const result = outcome?.name === d.name ? outcome : null}
        <button
          type="button"
          class="bar-inset small detail"
          class:copied={result?.ok === true}
          class:failed={result?.ok === false}
          aria-label="Copy {d.name}"
          title={d.value}
          onclick={() => oncopy(d)}
        >
          <span class="name">{d.name}</span>
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            {#if result?.ok}
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            {:else}
              <rect x="9" y="9" width="11" height="11" rx="2" />
              <path d="M5 15V6a2 2 0 0 1 2-2h9" />
            {/if}
          </svg>
        </button>
      {/each}
    </div>
  {/if}
</section>

<style>
  .details {
    flex: none;
    padding: var(--sh-space-3) var(--sh-space-4) var(--sh-space-4);
    background: var(--sh-bar);
  }
  /* The global focus colour is the band's own colour. */
  .details :focus-visible {
    outline-color: var(--sh-bar-text);
  }
  h2 {
    flex: none;
    margin: 0;
    color: var(--sh-bar-text);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    line-height: var(--sh-leading);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-3);
    margin-bottom: var(--sh-space-2);
    font-size: var(--sh-text-xs);
  }
  .outcome {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--sh-bar-text);
    line-height: var(--sh-leading);
  }
  .edit {
    min-height: 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--sh-bar-muted);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-regular);
    line-height: var(--sh-leading);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .edit:hover:not(:disabled) {
    background: none;
    color: var(--sh-bar-text);
  }
  .empty {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-3);
  }
  .empty p {
    margin: 0;
    color: var(--sh-bar-muted);
    font-size: var(--sh-text-xs);
  }
  /* my-details PRD §5.1: lower than the popup's other controls, so six details fit in two rows. */
  .small {
    height: 32px;
    min-height: 32px;
    padding: 0 var(--sh-space-3);
  }
  /* Three rows, then the list scrolls. The padding leaves room for the focus ring inside the scroll box. */
  .list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sh-space-2);
    max-height: calc(3 * 32px + 2 * var(--sh-space-2) + 2 * var(--sh-space-1));
    margin: calc(var(--sh-space-1) * -1);
    padding: var(--sh-space-1);
    scroll-padding: var(--sh-space-1);
    overflow-y: auto;
  }
  .detail {
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-2);
    max-width: 100%;
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    /* Room for descenders inside the clipped box. */
    line-height: var(--sh-leading);
  }
  svg {
    flex: none;
    width: 14px; /* style-ok: icon glyph size */
    height: 14px; /* style-ok: icon glyph size */
    fill: none;
    stroke: currentcolor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .detail.copied,
  .detail.copied:hover:not(:disabled) {
    background: var(--sh-paper);
    border-color: var(--sh-paper);
    color: var(--sh-ink);
  }
  .detail.failed,
  .detail.failed:hover:not(:disabled) {
    border-color: var(--sh-paper);
  }
</style>
