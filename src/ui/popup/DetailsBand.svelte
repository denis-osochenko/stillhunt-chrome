<!-- my-details HLD §7.1: the saved details as copy buttons, on the header's pine. -->
<script lang="ts">
  import { copied, notCopied, type Detail } from "@/tracker/details";
  import { fold } from "@/tracker/keys";
  import type { Band, Copy } from "./details-band.svelte";

  let {
    band,
    last,
    oncopy,
    onedit,
  }: {
    band: Exclude<Band, { kind: "hidden" }>;
    last: Copy;
    oncopy: (d: Detail) => void;
    /** Opens Settings at the My details section. */
    onedit: () => void;
  } = $props();
</script>

<section class="band" aria-labelledby="pp-details">
  <div class="head">
    <div>
      <h2 id="pp-details">My details</h2>
      {#if band.kind === "empty"}
        <p>Save what you paste often.</p>
      {/if}
    </div>
    <div class="side">
      {#if band.kind === "empty"}
        <button type="button" class="text" onclick={onedit}>Add</button>
      {:else}
        {#if band.edit}
          <button
            type="button"
            class="text"
            class:gone={last !== null}
            onclick={onedit}
          >
            Edit
          </button>
        {/if}
        {#if last}
          <!-- For the eye only: the popup's live region announces it. -->
          <span class="outcome" aria-hidden="true">
            {last.ok ? copied(last.name) : notCopied(last.name)}
          </span>
        {/if}
      {/if}
    </div>
  </div>
  {#if band.kind === "list"}
    <ul>
      {#each band.details as d (fold(d.name))}
        {@const mine = last?.name === d.name ? last : null}
        <li>
          <button
            type="button"
            class="bar-inset copy"
            class:copied={mine?.ok === true}
            class:failed={mine?.ok === false}
            aria-label="Copy {d.name}"
            title={d.value}
            onclick={() => oncopy(d)}
          >
            <span>{d.name}</span>
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              {#if mine?.ok}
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
    color: var(--sh-bar-text);
  }
  .band :global(:focus-visible) {
    outline-color: var(--sh-bar-text);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-3);
  }
  h2 {
    margin: 0;
    color: var(--sh-bar-text);
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
  }
  p {
    margin: var(--sh-space-1) 0 0;
    font-size: var(--sh-text-xs);
    color: var(--sh-bar-muted);
  }
  /* Edit and the outcome share one cell, so the row keeps its height. */
  .side {
    display: grid;
    justify-items: end;
    align-items: center;
    min-width: 0;
  }
  .side > * {
    grid-area: 1 / 1;
    line-height: var(--sh-leading);
  }
  .text {
    min-height: 0;
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sh-bar-muted);
    font-size: var(--sh-text-xs);
    text-decoration: underline;
  }
  .text:hover:not(:disabled) {
    background: transparent;
    color: var(--sh-bar-text);
  }
  .text.gone {
    visibility: hidden;
  }
  .outcome {
    max-width: 100%;
    overflow: hidden;
    font-size: var(--sh-text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Three rows of buttons and their two gaps; more scroll inside the band. */
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sh-space-2);
    max-height: 112px; /* style-ok: three rows of 32px buttons */
    overflow-y: auto;
    margin: var(--sh-space-2) 0 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    max-width: 100%;
  }
  /* 32px, not the popup's control height, so six details fit in two rows (branding §4). */
  .copy {
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-2);
    max-width: 100%;
    height: 32px; /* style-ok: the band's compact button */
    min-height: 0;
    margin: 0;
    padding: 0 var(--sh-space-3);
  }
  /* Inside the button, or the scroll box would cut the outline. */
  .copy:focus-visible {
    outline-offset: -4px; /* style-ok: focus outline inside the button */
  }
  .copy span {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .copy svg {
    flex: none;
    width: 14px; /* style-ok: icon glyph size */
    height: 14px; /* style-ok: icon glyph size */
    fill: none;
    stroke: currentcolor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .copy.copied,
  .copy.copied:hover:not(:disabled) {
    background: var(--sh-paper);
    border-color: var(--sh-paper);
    color: var(--sh-bar);
  }
  .copy.copied:focus-visible {
    outline-color: var(--sh-bar);
  }
  .copy.failed,
  .copy.failed:hover:not(:disabled) {
    border-color: var(--sh-paper);
  }
</style>
