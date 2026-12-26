<!-- my-details HLD §5: the band below the popup's footer; one click copies a detail. -->
<script lang="ts">
  import type { DetailsBandState } from "./controller.svelte";
  import type { Copier } from "./copy-details.svelte";

  let {
    band,
    copier,
    onopensettings,
  }: {
    band: DetailsBandState;
    copier: Copier;
    onopensettings: () => void;
  } = $props();
</script>

<section class="details" aria-labelledby="pp-details">
  <div class="head">
    <div class="text">
      <h2 id="pp-details">My details</h2>
      {#if band.details.length === 0}
        <p>Save what you paste often.</p>
      {/if}
    </div>
    {#if copier.outcome}
      <!-- The popup's live region says it; this copy is for the eyes only. -->
      <span class="outcome" aria-hidden="true">{copier.message}</span>
    {:else if band.action === "Edit"}
      <button type="button" class="edit" onclick={onopensettings}>Edit</button>
    {:else if band.action === "Add"}
      <button type="button" class="bar-inset add" onclick={onopensettings}>
        Add
      </button>
    {/if}
  </div>
  {#if band.details.length > 0}
    <div class="buttons">
      {#each band.details as detail (detail.name)}
        {@const shown =
          copier.outcome?.name === detail.name ? copier.outcome : null}
        <button
          type="button"
          class="bar-inset detail"
          class:copied={shown?.ok === true}
          class:failed={shown?.ok === false}
          aria-label="Copy {detail.name}"
          title={detail.value}
          onclick={() => void copier.run(detail)}
        >
          <span>{detail.name}</span>
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            {#if shown?.ok}
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            {:else}
              <rect x="9" y="9" width="11" height="11" rx="2" />
              <path d="M5 15H4V6a2 2 0 0 1 2-2h9v1" />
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
  /* As in BrandBar: the global focus colour is the band's own colour. */
  .details :focus-visible {
    outline-color: var(--sh-bar-text);
  }
  /* As tall as its button, so an outcome in its place moves nothing. */
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-3);
    min-height: var(--sh-space-5);
  }
  .text {
    flex: none;
  }
  h2 {
    margin: 0;
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-bar-text);
  }
  p {
    margin: var(--sh-space-1) 0 0;
    font-size: var(--sh-text-sm);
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
    min-height: var(--sh-space-5);
    padding: 0;
    border: 0;
    background: none;
    font-size: var(--sh-text-xs);
    color: var(--sh-bar-muted);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .edit:hover:not(:disabled) {
    background: none;
    color: var(--sh-bar-text);
  }
  /* Three rows, then the band scrolls inside itself. The padding leaves room for the focus ring. */
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sh-space-2);
    max-height: calc(
      var(--sh-space-6) * 3 + var(--sh-space-2) * 2 + var(--sh-space-1) * 2
    );
    margin: calc(var(--sh-space-2) - var(--sh-space-1))
      calc(var(--sh-space-1) * -1) calc(var(--sh-space-1) * -1);
    padding: var(--sh-space-1);
    overflow-y: auto;
  }
  /* branding.md §4: 32px, below the popup's 44px, so that six details fit in two rows. */
  .detail,
  .add {
    height: var(--sh-space-6);
    min-height: 0;
    padding: 0 var(--sh-space-3);
  }
  .detail {
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-2);
    max-width: 100%;
  }
  .detail span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: var(--sh-leading);
  }
  .detail svg {
    flex: none;
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .detail.failed {
    border-color: var(--sh-paper);
  }
  .detail.copied,
  .detail.copied:hover:not(:disabled) {
    background: var(--sh-paper);
    border-color: var(--sh-paper);
    color: var(--sh-ink);
  }
</style>
