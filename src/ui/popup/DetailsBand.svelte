<!-- my-details HLD §6: the pine band below the popup's buttons. One click copies a value. -->
<script lang="ts">
  import type { Detail } from "@/tracker/details";
  import {
    outcomeText,
    type CopyOutcome,
    type DetailsBand,
  } from "./details.svelte";

  type Props = {
    band: DetailsBand;
    outcome: CopyOutcome | null;
    oncopy: (d: Detail) => void;
    /** Opens Settings at My details. */
    onedit: () => void;
  };
  let { band, outcome, oncopy, onedit }: Props = $props();
</script>

<section class="details" aria-labelledby="details-heading">
  {#if band.details.length > 0}
    <div class="head">
      <h2 id="details-heading">My details</h2>
      {#if outcome}
        <!-- Announced by the popup's live region. -->
        <span class="outcome" aria-hidden="true">{outcomeText(outcome)}</span>
      {:else if band.editable}
        <button type="button" class="edit" onclick={onedit}>Edit</button>
      {/if}
    </div>
    <ul>
      {#each band.details as d (d.name)}
        {@const mine = outcome?.name === d.name ? outcome : null}
        <li>
          <button
            type="button"
            class="copy bar-inset"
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
                <path
                  d="M15 5.5V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h.5"
                />
              {/if}
            </svg>
          </button>
        </li>
      {/each}
    </ul>
  {:else}
    <div class="empty">
      <div>
        <h2 id="details-heading">My details</h2>
        <p>Save what you paste often.</p>
      </div>
      <button type="button" class="add bar-inset" onclick={onedit}>Add</button>
    </div>
  {/if}
</section>

<style>
  .details {
    /* PRD §5.1: lower than the popup's 44px controls, so six details fit in two rows. */
    --sh-control: 32px;
    flex: none;
    padding: var(--sh-space-3) var(--sh-space-4) var(--sh-space-4);
    background: var(--sh-bar);
    color: var(--sh-bar-text);
  }
  /* The global focus colour is the band's own colour. */
  .details :focus-visible {
    outline-color: var(--sh-bar-text);
  }
  .head,
  .empty {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-3);
  }
  h2 {
    flex: none;
    margin: 0;
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    line-height: var(--sh-leading);
    color: var(--sh-bar-text);
  }
  .edit,
  .outcome {
    font-size: var(--sh-text-xs);
    line-height: var(--sh-leading);
  }
  .edit {
    /* The target is larger than the text without moving it. */
    margin: calc(-1 * var(--sh-space-1)) calc(-1 * var(--sh-space-2));
    padding: var(--sh-space-1) var(--sh-space-2);
    min-height: 0;
    border: 0;
    background: transparent;
    font-weight: var(--sh-weight-regular);
    text-decoration: underline;
    color: var(--sh-bar-muted);
  }
  .edit:hover:not(:disabled) {
    background: transparent;
    color: var(--sh-bar-text);
  }
  .outcome {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: var(--sh-weight-semibold);
  }
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sh-space-2);
    /* Three rows show whole; more scroll. The padding keeps the focus ring inside the scroll box. */
    max-height: calc(
      3 * var(--sh-control) + 2 * var(--sh-space-2) + 2 * var(--sh-space-1)
    );
    margin: var(--sh-space-1) calc(-1 * var(--sh-space-1))
      calc(-1 * var(--sh-space-1));
    padding: var(--sh-space-1);
    overflow-y: auto;
    list-style: none;
  }
  li {
    min-width: 0;
    max-width: 100%;
  }
  .copy {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
    max-width: 100%;
    min-height: 0;
    padding: 0 var(--sh-space-3);
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: var(--sh-leading);
  }
  .copy svg {
    flex: none;
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .copied,
  .copied:hover:not(:disabled) {
    background: var(--sh-paper);
    border-color: var(--sh-paper);
    color: var(--sh-ink);
  }
  .failed {
    border-color: var(--sh-paper);
  }
  .empty p {
    margin: 0;
    font-size: var(--sh-text-sm);
    color: var(--sh-bar-muted);
  }
  .add {
    flex: none;
    min-height: 0;
    padding: 0 var(--sh-space-4);
  }
</style>
