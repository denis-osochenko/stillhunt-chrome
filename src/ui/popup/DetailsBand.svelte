<!-- The pine band at the foot of the popup: one button per filled detail, which copies it (my-details PRD §5). -->
<script lang="ts">
  import { DETAILS_TITLE, type Detail } from "@/tracker/details";
  import {
    outcomeText,
    type Band,
    type CopyOutcome,
  } from "./details-band.svelte";

  type Props = {
    band: Band;
    outcome: CopyOutcome | null;
    oncopy: (detail: Detail) => void;
    /** Opens Settings at the My details section. */
    onedit: () => void;
  };
  let { band, outcome, oncopy, onedit }: Props = $props();
</script>

{#if band.kind !== "hidden"}
  <section class="details" aria-labelledby="details-title">
    <div class="head">
      <h2 id="details-title">{DETAILS_TITLE}</h2>
      {#if band.kind === "empty"}
        <button type="button" class="bar-inset add" onclick={onedit}>
          Add
        </button>
      {:else if outcome !== null}
        <!-- The popup's live region reads it out. -->
        <span class="outcome" aria-hidden="true">{outcomeText(outcome)}</span>
      {:else if band.edit}
        <button type="button" class="link edit" onclick={onedit}>Edit</button>
      {/if}
      {#if band.kind === "empty"}
        <p>Save what you paste often.</p>
      {/if}
    </div>
    {#if band.kind === "list"}
      <ul>
        {#each band.details as detail (detail.name)}
          {const mine = $derived(
            outcome?.name === detail.name ? outcome : null,
          )}
          <li>
            <button
              type="button"
              class={[
                "bar-inset",
                { copied: mine?.ok === true, failed: mine?.ok === false },
              ]}
              aria-label="Copy {detail.name}"
              title={detail.value}
              onclick={() => oncopy(detail)}
            >
              <span class="name">{detail.name}</span>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                {#if mine?.ok === true}
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                {:else}
                  <rect x="9" y="9" width="11" height="11" rx="2" />
                  <path d="M5 15H4V4h11v1" />
                {/if}
              </svg>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

<style>
  .details {
    --sh-control: 32px; /* style-ok: the band's own control height (branding.md §4) */
    flex: none;
    padding: var(--sh-space-3) var(--sh-space-4) var(--sh-space-4);
    background: var(--sh-bar);
    color: var(--sh-bar-text);
  }
  /* The global focus colour is the bar's own colour: draw the ring in the bar's text colour. */
  .details :global(:focus-visible) {
    outline-color: var(--sh-bar-text);
  }
  /* As tall with Edit, with an outcome and with neither, so nothing moves. */
  .head {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    column-gap: var(--sh-space-3);
    min-height: var(--sh-space-5);
    font-size: var(--sh-text-xs);
  }
  .head > :nth-child(2) {
    justify-self: end;
  }
  h2 {
    margin: 0;
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-bar-text);
  }
  p {
    grid-row: 2;
    grid-column: 1;
    margin: 0;
    color: var(--sh-bar-muted);
    white-space: nowrap;
  }
  .add {
    grid-row: 1 / span 2;
    grid-column: 2;
    min-height: 0;
  }
  button.edit,
  button.edit:hover:not(:disabled) {
    font-size: var(--sh-text-xs);
    color: var(--sh-bar-muted);
  }
  button.edit:hover:not(:disabled) {
    color: var(--sh-bar-text);
  }
  .outcome {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Three rows, then it scrolls; the padding, taken back by the margin, is room for the focus ring. */
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sh-space-2);
    max-height: calc(
      3 * var(--sh-control) + 2 * var(--sh-space-2) + 2 * var(--sh-space-1)
    );
    margin: var(--sh-space-1) calc(-1 * var(--sh-space-1))
      calc(-1 * var(--sh-space-1));
    padding: var(--sh-space-1);
    list-style: none;
    overflow-y: auto;
  }
  li {
    max-width: 100%;
  }
  li button {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
    max-width: 100%;
    min-height: 0;
    padding: 0 var(--sh-space-3);
  }
  .name {
    overflow: hidden;
    line-height: var(--sh-leading);
    text-overflow: ellipsis;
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
  li .copied,
  li .copied:hover:not(:disabled) {
    background: var(--sh-paper);
    border-color: var(--sh-paper);
    color: var(--sh-ink);
  }
  li .failed,
  li .failed:hover:not(:disabled) {
    border-color: var(--sh-paper);
  }
</style>
