<!-- my-details HLD §5: the pine band at the foot of the popup: one copy button per detail that has a value. Rendering only; the rules live in details-band.svelte.ts. -->
<script lang="ts">
  import type { DetailsBandCtl } from "./details-band.svelte";

  let { band, onedit }: { band: DetailsBandCtl; onedit: () => void } = $props();
</script>

{#if band.mode === "empty"}
  <section class="details-band empty" aria-labelledby="details-band-title">
    <div class="words">
      <h2 id="details-band-title">My details</h2>
      <p>Save what you paste often.</p>
    </div>
    <button type="button" class="chip" onclick={() => onedit()}>Add</button>
  </section>
{:else if band.mode !== "hidden"}
  <section class="details-band" aria-labelledby="details-band-title">
    <div class="top">
      <h2 id="details-band-title">My details</h2>
      <!-- The words for the eye; the popup's one live region says them to a screen reader. -->
      {#if band.text !== ""}
        <span class="outcome" aria-hidden="true">{band.text}</span>
      {:else if band.mode === "edit"}
        <button type="button" class="edit" onclick={() => onedit()}>
          Edit
        </button>
      {/if}
    </div>
    <div class="list">
      {#each band.details as detail (detail.name)}
        {@const shown =
          band.outcome?.name === detail.name ? band.outcome : null}
        <button
          type="button"
          class="chip"
          class:copied={shown?.ok === true}
          class:failed={shown?.ok === false}
          aria-label="Copy {detail.name}"
          title={detail.value}
          onclick={() => void band.copy(detail)}
        >
          <span class="name">{detail.name}</span>
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            {#if shown?.ok === true}
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            {:else}
              <rect x="9" y="9" width="11" height="11" rx="2" />
              <path d="M5 15V6a2 2 0 0 1 2-2h9" />
            {/if}
          </svg>
        </button>
      {/each}
    </div>
  </section>
{/if}

<style>
  /* The header and this band frame the form: the same pine, in both themes. */
  .details-band {
    --row: 32px; /* style-ok: the band's button height, an exception to the popup's 44px controls (my-details PRD §5.1) */
    flex: none;
    padding: var(--sh-space-3) var(--sh-space-4) var(--sh-space-4);
    background: var(--sh-bar);
    color: var(--sh-bar-text);
  }
  /* The global focus colour is the band's own colour: draw the ring in the band's text colour. */
  .details-band :global(:focus-visible) {
    outline-color: var(--sh-bar-text);
  }
  .top,
  .empty {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-3);
  }
  .top {
    /* Edit and the outcome take turns here; the row keeps one height so nothing moves. */
    min-height: 20px; /* style-ok: one line of the row's 13px text */
    margin-bottom: var(--sh-space-2);
  }
  h2 {
    flex: none;
    margin: 0;
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-bar-text);
  }
  p {
    margin: var(--sh-space-1) 0 0;
    font-size: var(--sh-text-xs);
    color: var(--sh-bar-muted);
  }
  .outcome {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-bar-text);
  }
  .edit {
    min-height: 0;
    padding: 0;
    border: 0;
    border-radius: var(--sh-radius-sm);
    background: transparent;
    color: var(--sh-bar-muted);
    font-size: var(--sh-text-xs);
    line-height: var(--sh-leading);
    text-decoration: underline;
  }
  .edit:hover:not(:disabled) {
    background: transparent;
    color: var(--sh-bar-text);
  }
  /* Up to three rows of buttons; more scroll inside the band. The inset keeps a focus ring inside the scroll box. */
  .list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sh-space-2);
    box-sizing: content-box;
    max-height: calc(3 * var(--row) + 2 * var(--sh-space-2));
    margin: calc(-1 * var(--sh-space-1));
    padding: var(--sh-space-1);
    overflow-y: auto;
  }
  /* The look of the settings header's Open sheet button, one step shorter. */
  .chip {
    --inset: color-mix(in srgb, var(--sh-bar-text) 8%, transparent);
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-2);
    flex: none;
    box-sizing: border-box;
    max-width: 100%;
    height: var(--row);
    min-height: 0;
    padding: 0 var(--sh-space-3);
    background: var(--inset);
    border: 1px solid var(--sh-bar-line);
    border-radius: var(--sh-radius);
    color: var(--sh-bar-text);
    font-size: var(--sh-text-sm);
    font-weight: var(--sh-weight-semibold);
  }
  .chip:hover:not(:disabled) {
    background: var(--inset);
    border-color: var(--sh-bar-text);
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    /* Room for descenders inside the clipped box. */
    line-height: var(--sh-leading);
  }
  .chip svg {
    flex: none;
    width: 14px; /* style-ok: icon glyph size */
    height: 14px; /* style-ok: icon glyph size */
    fill: none;
    stroke: currentcolor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  /* Copied: solid paper, pine text and a check. The words in the heading row say it too. */
  .chip.copied,
  .chip.copied:hover:not(:disabled) {
    background: var(--sh-paper);
    border-color: var(--sh-paper);
    color: var(--sh-ink);
  }
  /* Failed: the same colours with a paper border. */
  .chip.failed,
  .chip.failed:hover:not(:disabled) {
    border-color: var(--sh-paper);
  }
  @media (prefers-reduced-motion: reduce) {
    .chip,
    .edit {
      transition: none;
    }
  }
</style>
