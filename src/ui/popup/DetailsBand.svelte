<!-- my-details PRD §5: the pine band of copy buttons at the foot of the popup. -->
<script lang="ts">
  import type { DetailsBandController } from "./details.svelte";

  let { ctl, onopen }: { ctl: DetailsBandController; onopen: () => void } =
    $props();
  const content = $derived(ctl.content);
  const outcome = $derived(ctl.outcome);
  const empty = $derived(content?.filled.length === 0);
</script>

{#if content}
  <section class="details" aria-labelledby="pp-details">
    <div class="head">
      <div class="title">
        <h2 id="pp-details">My details</h2>
        {#if empty}<p>Save what you paste often.</p>{/if}
      </div>
      {#if outcome && !empty}
        <!-- Not a live region: the popup's single one announces it. No space between the parts. -->
        <!-- prettier-ignore -->
        <span class="outcome"><span class="word">{outcome.before}</span><span class="what">{outcome.name}</span><span class="word">{outcome.after}</span></span>
      {:else if empty}
        <button type="button" class="bar-inset add" onclick={() => onopen()}>
          Add
        </button>
      {:else if content.editable}
        <button type="button" class="edit" onclick={() => onopen()}>
          Edit
        </button>
      {/if}
    </div>

    {#if !empty}
      <div class="copies">
        {#each content.filled as d (d.name)}
          {@const mine = outcome?.name === d.name ? outcome : null}
          <button
            type="button"
            class="bar-inset copy"
            class:copied={mine?.copied === true}
            class:failed={mine?.copied === false}
            aria-label="Copy {d.name}"
            title={d.value}
            onclick={() => void ctl.copy(d)}
          >
            <span class="name">{d.name}</span>
            {#if mine?.copied}
              <svg
                data-icon="check"
                viewBox="0 0 24 24"
                aria-hidden="true"
                focusable="false"
              >
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            {:else}
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <rect x="9" y="9" width="11" height="11" rx="2" />
                <path d="M5 15V6a2 2 0 0 1 2-2h9" />
              </svg>
            {/if}
          </button>
        {/each}
      </div>
    {/if}
  </section>
{/if}

<style>
  .details {
    --sh-control: 32px;
    flex: none;
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    padding: var(--sh-space-3) var(--sh-space-4) var(--sh-space-4);
    background: var(--sh-bar);
  }
  /* The global focus colour is the band's own colour. */
  .details :focus-visible {
    outline-color: var(--sh-bar-text);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-3);
  }
  .title {
    flex: none;
  }
  h2 {
    margin: 0;
    color: var(--sh-bar-text);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    line-height: var(--sh-leading);
  }
  p {
    margin: 0;
    color: var(--sh-bar-muted);
    font-size: var(--sh-text-xs);
  }
  .edit,
  .outcome {
    font-size: var(--sh-text-xs);
    line-height: var(--sh-leading);
  }
  .edit {
    min-height: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sh-bar-muted);
    font-weight: var(--sh-weight-regular);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .edit:hover:not(:disabled) {
    background: transparent;
    color: var(--sh-bar-text);
  }
  .outcome {
    display: flex;
    justify-content: flex-end;
    min-width: 0;
    color: var(--sh-bar-text);
    white-space: nowrap;
  }
  .word {
    flex: none;
    white-space: pre;
  }
  .what,
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: pre;
  }
  .add {
    flex: none;
    padding: 0 var(--sh-space-4);
  }
  /* Three rows, then it scrolls. The padding, undone by the margin, leaves room for the focus ring. */
  .copies {
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    gap: var(--sh-space-2);
    max-height: calc(
      3 * var(--sh-control) + 2 * var(--sh-space-2) + 2 * var(--sh-space-1)
    );
    overflow-y: auto;
    margin: calc(var(--sh-space-1) * -1);
    padding: var(--sh-space-1);
    scroll-padding: var(--sh-space-1);
    scrollbar-color: var(--sh-bar-line) transparent;
  }
  .copy {
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-2);
    max-width: 100%;
    padding: 0 var(--sh-space-3);
  }
  .name {
    line-height: var(--sh-leading);
  }
  button.copy.copied {
    background: var(--sh-paper);
    border-color: var(--sh-paper);
    color: var(--sh-bar);
  }
  button.copy.failed {
    border-color: var(--sh-paper);
  }
  svg {
    flex: none;
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
