<!-- My details (PRD §5.1): the pine band under the footer, one copy button per saved detail. Rendering only; the outcome is announced by the popup's live region. -->
<script lang="ts">
  import type { Detail } from "@/tracker/details";
  import {
    outcomeText,
    type BandModel,
    type CopyOutcome,
  } from "./details-band.svelte";

  let {
    model,
    outcome,
    oncopy,
    onedit,
  }: {
    model: BandModel;
    outcome: CopyOutcome | null;
    oncopy: (d: Detail) => void;
    /** Edit and Add: the settings section. */
    onedit: () => void;
  } = $props();
</script>

<section class="band" aria-labelledby="pp-details">
  {#if model.kind === "empty"}
    <div class="empty">
      <div>
        <h2 id="pp-details">My details</h2>
        <p>Save what you paste often.</p>
      </div>
      <button type="button" class="bar-inset chip" onclick={onedit}>Add</button>
    </div>
  {:else}
    <div class="head">
      <h2 id="pp-details">My details</h2>
      {#if outcome}
        <span class="outcome" aria-hidden="true">{outcomeText(outcome)}</span>
      {:else if model.editable}
        <button type="button" class="edit" onclick={onedit}>Edit</button>
      {/if}
    </div>
    <div class="chips">
      {#each model.details as d (d.name)}
        {@const mine = outcome?.name === d.name ? outcome : null}
        <button
          type="button"
          class="bar-inset chip"
          class:copied={mine?.ok === true}
          class:failed={mine?.ok === false}
          aria-label="Copy {d.name}"
          title={d.value}
          onclick={() => oncopy(d)}
        >
          <span class="name">{d.name}</span>
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            {#if mine?.ok}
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
  .band {
    flex: none;
    background: var(--sh-bar);
    color: var(--sh-bar-text);
    padding: var(--sh-space-3) var(--sh-space-4) var(--sh-space-4);
  }
  /* The global focus colour is the bar's own colour: draw the ring in the bar's text colour. */
  .band :focus-visible {
    outline-color: var(--sh-bar-text);
  }
  h2 {
    margin: 0;
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    line-height: var(--sh-leading);
    color: var(--sh-bar-text);
  }
  /* As tall with Edit as with an outcome: nothing below moves. */
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-3);
    min-height: var(--sh-space-5);
    margin-bottom: var(--sh-space-2);
  }
  h2,
  .edit {
    flex: none;
  }
  .edit,
  .outcome {
    font-size: var(--sh-text-xs);
  }
  .outcome {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button.edit {
    min-height: var(--sh-space-5);
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sh-bar-muted);
    text-decoration: underline;
  }
  button.edit:hover {
    background: transparent;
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
    font-size: var(--sh-text-xs);
    color: var(--sh-bar-muted);
  }
  /* Three rows, then they scroll; the padding leaves room for the focus rings. */
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sh-space-2);
    box-sizing: border-box;
    max-height: calc(3 * 32px + 2 * var(--sh-space-2) + 2 * var(--sh-space-1));
    overflow-y: auto;
    margin: calc(-1 * var(--sh-space-1));
    padding: var(--sh-space-1);
  }
  /* PRD §5.1: 32px, the one popup control below the 44px height (branding §4). */
  .chip {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: var(--sh-space-2);
    height: 32px;
    min-height: 32px;
    max-width: 100%;
    padding: 0 var(--sh-space-3);
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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
  button.copied,
  button.copied:hover:not(:disabled) {
    background: var(--sh-paper);
    border-color: var(--sh-paper);
    color: var(--sh-bar);
  }
  button.failed {
    border-color: var(--sh-paper);
  }
</style>
