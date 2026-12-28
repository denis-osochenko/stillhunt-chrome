<!-- my-details HLD §8: the pine band at the foot of the popup, one copy button per detail. -->
<script lang="ts">
  import type { Band } from "./details-band";
  import type { CopyOutcome } from "./copier.svelte";
  import { COPY_TEXT } from "./copier.svelte";

  let {
    band,
    outcome,
    oncopy,
    onedit,
  }: {
    band: Exclude<Band, { kind: "hidden" }>;
    outcome: CopyOutcome | null;
    oncopy(detail: { name: string; value: string }): void;
    onedit(): void;
  } = $props();

  const stateOf = (name: string) =>
    outcome?.name !== name ? undefined : outcome.ok ? "copied" : "failed";

  /** Cut here and not by the row's ellipsis, which would cut "copied" instead of the name. */
  const shortName = (name: string) => {
    const chars = [...name];
    return chars.length <= 24 ? name : `${chars.slice(0, 23).join("")}…`;
  };
</script>

<section class="pp-details" aria-labelledby="pp-details-title">
  {#if band.kind === "copy"}
    <div class="head">
      <h2 id="pp-details-title">My details</h2>
      {#if outcome}
        <!-- Hidden from assistive technology: the popup's live region says it. -->
        <span class="said" aria-hidden="true">
          {(outcome.ok ? COPY_TEXT.done : COPY_TEXT.failed)(
            shortName(outcome.name),
          )}
        </span>
      {:else if band.edit}
        <button type="button" class="edit" onclick={onedit}>Edit</button>
      {/if}
    </div>
    <ul>
      {#each band.details as detail (detail.name)}
        {@const state = stateOf(detail.name)}
        <li>
          <button
            type="button"
            class="copy"
            aria-label="Copy {detail.name}"
            title={detail.value}
            data-state={state}
            onclick={() => oncopy(detail)}
          >
            <span>{detail.name}</span>
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              {#if state === "copied"}
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              {:else}
                <rect x="9" y="9" width="11" height="11" rx="2" />
                <path d="M5 15V6a2 2 0 0 1 2-2h8" />
              {/if}
            </svg>
          </button>
        </li>
      {/each}
    </ul>
  {:else}
    <div class="hint">
      <div>
        <h2 id="pp-details-title">My details</h2>
        <p>Save what you paste often.</p>
      </div>
      <button type="button" class="add" onclick={onedit}>Add</button>
    </div>
  {/if}
</section>

<style>
  .pp-details {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    padding: var(--sh-space-3) var(--sh-space-4) var(--sh-space-4);
    background: var(--sh-bar);
    color: var(--sh-bar-text);
  }
  /* The bar is the light theme's focus colour: ring in the bar's text colour. */
  .pp-details :focus-visible {
    outline-color: var(--sh-bar-text);
  }
  h2 {
    flex: none;
    margin: 0;
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-bar-text);
  }
  /* One height for Edit and for the outcome, so nothing moves. */
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-3);
    height: var(--sh-space-5);
  }
  .said {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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
  /* Three rows, then it scrolls. The padding, taken back by the margin, leaves room for the focus ring. */
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sh-space-2);
    max-height: calc(
      var(--sh-control-sm) * 3 + var(--sh-space-2) * 2 + var(--sh-space-1) * 2
    );
    overflow-y: auto;
    scroll-padding: var(--sh-space-1);
    margin: calc(var(--sh-space-1) * -1);
    padding: var(--sh-space-1);
    list-style: none;
  }
  li {
    display: flex;
    min-width: 0;
    max-width: 100%;
  }
  .copy,
  .add {
    min-height: 0;
    height: var(--sh-control-sm);
    padding: 0 var(--sh-space-3);
    border: 1px solid var(--sh-bar-line);
    border-radius: var(--sh-radius);
    background: color-mix(in srgb, var(--sh-bar-text) 8%, transparent);
    color: var(--sh-bar-text);
    font-size: var(--sh-text-sm);
    font-weight: var(--sh-weight-semibold);
  }
  .copy:hover:not(:disabled),
  .add:hover:not(:disabled) {
    border-color: var(--sh-bar-text);
    background: color-mix(in srgb, var(--sh-bar-text) 8%, transparent);
  }
  .copy {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
    min-width: 0;
    max-width: 100%;
  }
  .copy span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    line-height: var(--sh-leading-tight);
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
  .copy[data-state="copied"],
  .copy[data-state="copied"]:hover:not(:disabled) {
    border-color: var(--sh-bar-text);
    background: var(--sh-bar-text);
    color: var(--sh-bar);
  }
  .copy[data-state="failed"] {
    border-color: var(--sh-bar-text);
  }
  .hint {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-3);
  }
  .hint p {
    margin: 0;
    font-size: var(--sh-text-xs);
    color: var(--sh-bar-muted);
  }
  .add {
    flex: none;
  }
</style>
