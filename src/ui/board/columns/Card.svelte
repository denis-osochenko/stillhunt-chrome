<!-- board HLD §7, PRD §6: one card. Click opens the panel; the menu button opens the card menu. -->
<script lang="ts">
  import StatusPill from "@/ui/kit/StatusPill.svelte";
  import { isFile } from "@/ui/file/text";
  import { canWrite } from "@/ui/shared/can-write";
  import CardMenu from "./CardMenu.svelte";
  import type { BoardController } from "../state/controller.svelte";
  import { beginDrag } from "./drag";
  import { cardAge } from "./card-text";
  import type { Card } from "../model";

  let { card, ctl }: { card: Card; ctl: BoardController } = $props();

  let menu = $state(false);
  let more: HTMLButtonElement | undefined;
  let article: HTMLElement | undefined;
  let endDrag: (() => void) | null = null;
  const draggable = $derived(canWrite(ctl.snapshot));

  /** Closes the menu; focus returns to its menu button (PRD §12) unless the user moved on (outside click, scroll). */
  function close(focus = true) {
    menu = false;
    if (focus) more?.focus();
  }

  // The source card leaving the DOM mid-drag must not leave ctl.drag set.
  $effect(() => () => dragend());

  function dragstart(e: DragEvent) {
    menu = false;
    if (article) endDrag = beginDrag(e, article, card.key, ctl);
  }

  function dragend() {
    endDrag?.();
    endDrag = null;
  }
  const age = $derived(cardAge(card));
</script>

<article
  bind:this={article}
  draggable={draggable ? "true" : undefined}
  ondragstart={dragstart}
  ondragend={dragend}
  class="card"
  class:sel={ctl.selected === card.key}
  class:saving={card.pending === "saving"}
  class:dragging={ctl.drag?.key === card.key}
  class:flash={ctl.highlight === card.key}
  class:open={menu}
  data-key={card.key}
>
  <button class="body" onclick={() => (ctl.selected = card.key)}>
    <span class="co">{card.company}</span>
    {#if card.title !== ""}
      <span class="ti">{card.title}</span>
    {:else}
      <span class="ti none">Whole company</span>
    {/if}
    {#if card.duplicate}
      <span
        class="dup"
        title={isFile(ctl.snapshot)
          ? "Two rows share this company and title. Edit one of them here or in the file."
          : "Two rows share this company and title. Edit one of them in the sheet."}
      >
        Duplicate row
      </span>
    {/if}
    <span class="foot">
      {#if card.showPill}<StatusPill label={card.label} tone={card.tone} />{/if}
      <span class="r">
        {#if card.hasNotes}<span
            class="notes"
            role="img"
            aria-label="Has notes"
          >
            ✎
          </span>{/if}
        {#if age.text !== ""}<span class={age.kind}>{age.text}</span>{/if}
      </span>
    </span>
  </button>
  <button
    bind:this={more}
    class="more"
    aria-label="Card menu"
    title="Card menu"
    aria-haspopup="menu"
    aria-expanded={menu}
    onclick={() => (menu = !menu)}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="5.5" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="12" cy="18.5" r="1.75" />
    </svg>
  </button>
  {#if menu}
    <CardMenu {card} {ctl} onclose={close} />
  {/if}
</article>

<style>
  .card {
    position: relative;
    flex: none;
    background: var(--sh-surface);
    border: 1px solid var(--sh-line);
    border-radius: var(--sh-radius);
    content-visibility: auto;
    contain-intrinsic-size: auto 84px;
  }
  /* The menu is fixed; paint containment would clip it to the card (board HLD §7). */
  .card.open {
    content-visibility: visible;
  }
  .card:hover {
    border-color: var(--sh-field-line);
  }
  .card.sel {
    outline: 2px solid var(--sh-heading);
    outline-offset: 1px;
  }
  .card.saving,
  .card.dragging {
    opacity: 0.5;
  }
  .card.flash {
    border-color: var(--sh-heading);
    box-shadow: var(--sh-focus-ring);
  }
  .body {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    width: 100%;
    border: 0;
    background: transparent;
    padding: var(--sh-space-3);
    text-align: left;
    font-weight: var(--sh-weight-regular);
    line-height: var(--sh-leading-tight);
    color: var(--sh-text);
  }
  .body:hover:not(:disabled) {
    background: var(--sh-hover);
  }
  .co {
    font-weight: var(--sh-weight-semibold);
    font-size: var(--sh-text-md);
    padding-right: var(--sh-space-5);
  }
  .ti {
    margin-top: 0;
    font-size: var(--sh-text-sm);
  }
  .ti.none {
    color: var(--sh-muted);
    font-style: italic;
  }
  .dup {
    margin-top: var(--sh-space-1);
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sh-space-2);
    margin-top: var(--sh-space-2);
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
  }
  .foot:empty {
    display: none;
  }
  .r {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
    margin-left: auto;
  }
  .stale {
    padding: 0 var(--sh-space-2);
    border-radius: var(--sh-radius-pill);
    background: var(--sh-notice-bg);
    border: 1px solid var(--sh-notice-line);
    color: var(--sh-notice-text);
    font-weight: var(--sh-weight-semibold);
  }
  .waiting {
    color: var(--sh-alert);
    font-weight: var(--sh-weight-semibold);
  }
  .more {
    position: absolute;
    top: var(--sh-space-1);
    right: var(--sh-space-1);
    display: grid;
    place-items: center;
    width: 28px;
    min-height: 28px;
    padding: 0;
    border: 0;
    border-radius: var(--sh-radius-pill);
    background: transparent;
    color: var(--sh-muted);
    opacity: 0;
  }
  .more svg {
    width: 18px;
    height: 18px;
    fill: currentcolor;
  }
  .card:hover .more,
  .more:focus-visible,
  .more[aria-expanded="true"] {
    opacity: 1;
  }
  .more:hover:not(:disabled),
  .more[aria-expanded="true"] {
    background: color-mix(in srgb, var(--sh-text) 9%, transparent);
    color: var(--sh-heading);
  }
</style>
