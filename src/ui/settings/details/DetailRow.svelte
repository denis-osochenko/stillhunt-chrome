<!-- One detail in Settings (my-details PRD §6): its two fields, the remove button and its error. -->
<script lang="ts">
  import type { Field, Row } from "./rows";

  let {
    row,
    onenter,
    onleavefield,
    onremove,
  }: {
    row: Row;
    /** Enter in a field. */
    onenter: () => void;
    /** The focus left a field; `stays` tells whether it is still in the row. */
    onleavefield: (stays: () => boolean) => void;
    onremove: () => void;
  } = $props();

  let li = $state<HTMLElement | null>(null); // null again once the row is gone
  const errorId = $derived(`detail-${row.id}-error`);
  const label = $derived(row.saved?.name ?? "");

  const wrong = (field: Field) =>
    row.error?.field === field
      ? { "aria-invalid": true as const, "aria-describedby": errorId }
      : {};

  function onkeydown(e: KeyboardEvent): void {
    // Enter that picks a word in an input method is not ours.
    if (e.key === "Enter" && !e.isComposing) onenter();
  }
  function onfocusout(e: FocusEvent): void {
    // While the focus moves, only the event knows where to; when just the window lost it, only the document does.
    const to = e.relatedTarget as Node | null;
    onleavefield(
      () => !!li && (li.contains(to) || li.contains(document.activeElement)),
    );
  }
</script>

<li bind:this={li}>
  <input
    id="detail-{row.id}-name"
    class="name"
    type="text"
    autocomplete="off"
    aria-label="Name"
    {...wrong("name")}
    bind:value={row.name}
    {onkeydown}
    {onfocusout}
  />
  <input
    class="value"
    type="text"
    autocomplete="off"
    placeholder="Not set"
    aria-label={label ? `${label} value` : "Value"}
    {...wrong("value")}
    bind:value={row.value}
    {onkeydown}
    {onfocusout}
  />
  <button
    id="detail-{row.id}-remove"
    type="button"
    class="quiet remove"
    aria-label={label ? `Remove ${label}` : "Remove the new detail"}
    title="Remove"
    onclick={() => onremove()}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v5M14 11v5" />
    </svg>
  </button>
  {#if row.error}
    <p role="alert" id={errorId}>{row.error.text}</p>
  {/if}
</li>

<style>
  /* The columns are the list's: DetailsSection.svelte. */
  li {
    display: grid;
    grid-template-columns: subgrid;
    grid-column: 1 / -1;
    align-items: center;
  }
  input {
    width: 100%;
    min-width: 0;
  }
  .remove {
    display: grid;
    place-items: center;
    width: var(--sh-control);
    padding: 0;
  }
  svg {
    width: 18px; /* style-ok: icon glyph size */
    height: 18px; /* style-ok: icon glyph size */
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  p {
    grid-column: 1 / -1;
    margin: var(--sh-space-2) 0 0;
    padding: var(--sh-space-2) var(--sh-space-3);
    font-size: var(--sh-text-sm);
  }
</style>
