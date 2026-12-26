<!-- my-details PRD §5: the pine band under the popup's footer. Rendering only; the rules live in the controller. -->
<script lang="ts">
  import type { createPopup } from "./controller.svelte";
  import { copyWords } from "./copy.svelte";

  let { ctl }: { ctl: ReturnType<typeof createPopup> } = $props();
  const band = $derived(ctl.detailsBand);
  const outcome = $derived(ctl.copyOutcome);
</script>

{#if band !== null}
  <section class="band" aria-labelledby="pp-details">
    <div class="head">
      {#if band.kind === "add"}
        <div class="lead">
          <h2 id="pp-details">My details</h2>
          <p>Save what you paste often.</p>
        </div>
        <button
          type="button"
          class="bar-inset"
          onclick={() => void ctl.openMyDetails()}
        >
          Add
        </button>
      {:else}
        <h2 id="pp-details">My details</h2>
        {#if outcome !== null}
          <span class="outcome">{copyWords(outcome)}</span>
        {:else if band.edit}
          <button
            type="button"
            class="edit"
            onclick={() => void ctl.openMyDetails()}
          >
            Edit
          </button>
        {/if}
      {/if}
    </div>
    {#if band.kind === "buttons"}
      <ul class="copies">
        {#each band.buttons as d (d.name)}
          {@const done = outcome?.ok === true && outcome.name === d.name}
          {@const failed = outcome?.ok === false && outcome.name === d.name}
          <li>
            <button
              type="button"
              class="copy"
              class:done
              class:failed
              aria-label={`Copy ${d.name}`}
              title={d.value}
              onclick={() => void ctl.copyDetail(d)}
            >
              <span class="name">{d.name}</span>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                {#if done}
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
{/if}

<style>
  /* Pine like the brand bar; the same in both themes. Padding: 12 top, 16 sides and bottom. */
  .band {
    flex: none;
    padding: var(--sh-space-3) var(--sh-space-4) var(--sh-space-4);
    background: var(--sh-bar);
    color: var(--sh-bar-text);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-3);
    min-height: 32px;
  }
  .lead {
    min-width: 0;
  }
  .band h2 {
    margin: 0;
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-bar-text);
  }
  .band p {
    margin: var(--sh-space-1) 0 0;
    max-width: none;
    font-size: var(--sh-text-xs);
    color: var(--sh-bar-muted);
  }
  .outcome {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-bar-text);
    text-align: right;
  }
  /* A text button in the heading row: underlined, muted until hovered. */
  .edit {
    flex: none;
    min-height: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    color: var(--sh-bar-muted);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    text-decoration: underline;
  }
  .edit:hover:not(:disabled) {
    background: transparent;
    color: var(--sh-bar-text);
  }
  .band :global(button.bar-inset) {
    flex: none;
    padding: 0 var(--sh-space-4);
  }
  /* Up to three rows of buttons, then the list scrolls inside the band. 32px rows, 8px gaps. */
  .copies {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sh-space-2);
    margin: var(--sh-space-2) 0 0;
    padding: 0;
    list-style: none;
    max-height: calc(3 * 32px + 2 * var(--sh-space-2));
    overflow-y: auto;
  }
  .copies li {
    max-width: 100%;
    min-width: 0;
  }
  /* Rest: a faint paper tint with a paper-line border. Buttons keep their size in every state. */
  .copy {
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-2);
    box-sizing: border-box;
    max-width: 100%;
    height: 32px;
    min-height: 0;
    padding: 0 var(--sh-space-3);
    border: 1px solid var(--sh-bar-line);
    border-radius: var(--sh-radius);
    background: color-mix(in srgb, var(--sh-bar-text) 8%, transparent);
    color: var(--sh-bar-text);
    font-size: var(--sh-text-sm);
    font-weight: var(--sh-weight-semibold);
    white-space: nowrap;
  }
  .copy:hover:not(:disabled) {
    background: color-mix(in srgb, var(--sh-bar-text) 16%, transparent);
    border-color: var(--sh-bar-text);
  }
  /* Failed: keeps its colours, with a paper border. */
  .copy.failed,
  .copy.failed:hover:not(:disabled) {
    border-color: var(--sh-bar-text);
  }
  /* Copied: solid paper with pine text. */
  .copy.done,
  .copy.done:hover:not(:disabled) {
    background: var(--sh-bar-text);
    border-color: var(--sh-bar-text);
    color: var(--sh-bar);
  }
  /* Keyboard focus inside the pine band is paper-coloured, inset so the list does not clip it. */
  .copy:focus-visible,
  .edit:focus-visible,
  .band :global(button.bar-inset:focus-visible) {
    outline: 2px solid var(--sh-bar-text);
    outline-offset: 2px;
  }
  .copy:focus-visible {
    outline-offset: -4px;
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .copy svg {
    flex: none;
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
