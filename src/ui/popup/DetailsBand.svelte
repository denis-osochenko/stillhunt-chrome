<!-- my-details HLD §6: the band below the popup's views: one button per detail, copied in one click. Rendering only. -->
<script lang="ts">
  import type { Detail } from "@/tracker/details";
  import type { CopyOutcome } from "./copy-detail.svelte";

  let {
    band,
    details,
    outcome,
    oncopy,
    onopen,
  }: {
    /** `copy` has no Edit; `add` is the invitation when nothing is filled in. */
    band: "none" | "copy" | "edit" | "add";
    details: Detail[];
    outcome: CopyOutcome | null;
    oncopy: (d: Detail) => void;
    onopen: () => void;
  } = $props();
</script>

{#if band === "add"}
  <section class="details add">
    <div>
      <h2>My details</h2>
      <p>Save what you paste often.</p>
    </div>
    <button type="button" class="bar-inset add-button" onclick={() => onopen()}>
      Add
    </button>
  </section>
{:else if band !== "none"}
  <section class="details">
    <div class="head">
      <h2>My details</h2>
      {#if outcome}
        <!-- The popup's live region says it; this is the copy for the eye. -->
        <span class="outcome" aria-hidden="true">{outcome.text}</span>
      {:else if band === "edit"}
        <button type="button" class="link edit" onclick={() => onopen()}>
          Edit
        </button>
      {/if}
    </div>
    <div class="list">
      {#each details as d (d.name)}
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
          {#if mine?.ok}
            <svg
              data-icon="check"
              viewBox="0 0 24 24"
              aria-hidden="true"
              focusable="false"
            >
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          {:else}
            <svg
              data-icon="copy"
              viewBox="0 0 24 24"
              aria-hidden="true"
              focusable="false"
            >
              <rect x="9" y="9" width="11" height="11" rx="2" />
              <path d="M5 15V6a2 2 0 0 1 2-2h8" />
            </svg>
          {/if}
        </button>
      {/each}
    </div>
  </section>
{/if}

<style>
  .details {
    flex: none;
    padding: var(--sh-space-3) var(--sh-space-4) var(--sh-space-4);
    background: var(--sh-bar);
    color: var(--sh-bar-text);
  }
  h2 {
    margin: 0;
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-bar-text);
    white-space: nowrap;
  }
  /* One height, so the row does not move when the words take Edit's place. */
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-3);
    height: var(--sh-space-5);
    margin-bottom: var(--sh-space-1);
  }
  .edit,
  .edit:hover:not(:disabled) {
    color: var(--sh-bar-muted);
    font-size: var(--sh-text-xs);
  }
  .edit:hover:not(:disabled) {
    color: var(--sh-bar-text);
  }
  .outcome {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--sh-text-xs);
  }
  /* Three rows of buttons, then it scrolls. The padding, taken back by the margin, keeps focus rings from being clipped. */
  .list {
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    gap: var(--sh-space-2);
    max-height: calc(
      3 * var(--sh-space-6) + 2 * var(--sh-space-2) + 2 * var(--sh-space-1)
    );
    overflow-y: auto;
    margin: calc(-1 * var(--sh-space-1));
    padding: var(--sh-space-1);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-2);
    max-width: 100%;
    height: var(--sh-space-6);
    min-height: 0;
    padding: 0 var(--sh-space-3);
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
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
  .copied,
  .copied:hover:not(:disabled) {
    background: var(--sh-paper);
    border-color: var(--sh-paper);
    color: var(--sh-ink);
  }
  .failed {
    border-color: var(--sh-paper);
  }
  .add {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-3);
  }
  .add p {
    margin: 0;
    font-size: var(--sh-text-xs);
    color: var(--sh-bar-muted);
  }
  .add-button {
    flex: none;
    height: var(--sh-space-6);
    min-height: 0;
    padding: 0 var(--sh-space-4);
  }
  button:focus-visible {
    outline-color: var(--sh-bar-text);
  }
</style>
