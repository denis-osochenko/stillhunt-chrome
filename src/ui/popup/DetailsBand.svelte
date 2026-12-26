<!-- my-details HLD §6: the band under the popup: one copy button per filled detail. The popup's live region says the outcome. -->
<script lang="ts">
  import type { Detail } from "@/tracker/details";
  import { outcomeText, type CopyOutcome } from "./copy-detail.svelte";

  let {
    details,
    editable,
    copied,
    oncopy,
    onedit,
  }: {
    details: Detail[];
    editable: boolean;
    copied: CopyOutcome | null;
    oncopy: (d: Detail) => void;
    onedit: () => void;
  } = $props();
</script>

<section class="band" aria-labelledby="details-title">
  {#if details.length === 0}
    <div class="empty">
      <div>
        <h2 id="details-title">My details</h2>
        <p>Save what you paste often.</p>
      </div>
      <button type="button" class="bar-inset add" onclick={() => onedit()}>
        Add
      </button>
    </div>
  {:else}
    <div class="head">
      <h2 id="details-title">My details</h2>
      {#if copied}
        <span class="outcome" aria-hidden="true">{outcomeText(copied)}</span>
      {:else if editable}
        <button type="button" class="edit" onclick={() => onedit()}>
          Edit
        </button>
      {/if}
    </div>
    <ul>
      {#each details as d (d.name)}
        {@const outcome = copied?.name === d.name ? copied : null}
        <li>
          <button
            type="button"
            class="bar-inset detail"
            class:copied={outcome?.ok === true}
            class:failed={outcome?.ok === false}
            aria-label="Copy {d.name}"
            title={d.value}
            onclick={() => oncopy(d)}
          >
            <span>{d.name}</span>
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              {#if outcome?.ok}
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              {:else}
                <rect x="9" y="9" width="11" height="11" rx="2" />
                <path d="M5 15V6a2 2 0 0 1 2-2h9" />
              {/if}
            </svg>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .band {
    flex: none;
    padding: var(--sh-space-3) var(--sh-space-4) var(--sh-space-4);
    background: var(--sh-bar);
  }
  /* The global focus colour is the bar's own colour: the ring is paper, as in BrandBar. */
  .band :global(:focus-visible) {
    outline-color: var(--sh-bar-text);
  }
  h2 {
    flex: none;
    margin: 0;
    color: var(--sh-bar-text);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
  }
  /* One height, with Edit or an outcome, so nothing below moves. */
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-3);
    height: var(--sh-space-5);
    margin-bottom: var(--sh-space-2);
  }
  .outcome {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--sh-bar-text);
    font-size: var(--sh-text-xs);
  }
  .edit {
    min-height: 0;
    height: var(--sh-space-5);
    padding: 0;
    border: 0;
    background: none;
    color: var(--sh-bar-muted);
    font-size: var(--sh-text-xs);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .edit:hover:not(:disabled) {
    background: none;
    color: var(--sh-bar-text);
  }
  /* Three rows of buttons, then the list scrolls. The padding, taken back by the margin, keeps the focus ring inside the scroll box. */
  ul {
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    gap: var(--sh-space-2);
    max-height: calc(
      3 * var(--sh-space-6) + 2 * var(--sh-space-2) + 2 * var(--sh-space-1)
    );
    overflow-y: auto;
    scroll-padding: var(--sh-space-1);
    margin: calc(-1 * var(--sh-space-1));
    padding: var(--sh-space-1);
    list-style: none;
  }
  li {
    display: flex;
    min-width: 0;
    max-width: 100%;
  }
  /* 32px, under the popup's control height, so that six details fit in two rows. */
  .detail {
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-2);
    max-width: 100%;
    min-height: 0;
    height: var(--sh-space-6);
    padding: 0 var(--sh-space-3);
    /* The copied look swaps text and ground together: a fading ground would hide the name. */
    transition: none;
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
  .detail.copied,
  .detail.copied:hover:not(:disabled) {
    background: var(--sh-paper);
    border-color: var(--sh-paper);
    color: var(--sh-ink);
  }
  .detail.failed {
    border-color: var(--sh-paper);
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
  .add {
    flex: none;
    min-height: 0;
    height: var(--sh-space-6);
  }
</style>
