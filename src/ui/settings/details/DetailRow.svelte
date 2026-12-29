<!-- One detail in Settings: its two fields, the remove button, and what is wrong with it. -->
<script lang="ts">
  import type { DetailField, DetailRow } from "./detail-row.svelte";
  import type { Leave } from "./details-list.svelte";

  type Props = {
    row: DetailRow;
    oninput: (field: DetailField, text: string) => void;
    onleave: (how: () => Leave) => void;
    onremove: () => void;
  };
  let { row, oninput, onleave, onremove }: Props = $props();

  let item: HTMLElement | null; // null once the row is gone
  const errorId = $derived(`detail-${row.id}-error`);
  const label = $derived(row.saved?.name ?? "");

  function focusout(e: FocusEvent) {
    const next = e.relatedTarget;
    onleave(() => {
      // Another window took the focus: the field is still the page's active element.
      const active = document.activeElement;
      return item?.contains(next as Node | null) || item?.contains(active)
        ? "within"
        : "left";
    });
  }

  function keydown(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    onleave(() => "enter");
  }
</script>

<li bind:this={item} onfocusout={focusout}>
  <input
    id="detail-{row.id}-name"
    aria-label="Name"
    autocomplete="off"
    spellcheck="false"
    value={row.name}
    aria-invalid={row.errorField === "name" ? "true" : undefined}
    aria-describedby={row.errorField === "name" ? errorId : undefined}
    oninput={(e) => oninput("name", e.currentTarget.value)}
    onkeydown={keydown}
  />
  <input
    aria-label={label ? `${label} value` : "Value"}
    autocomplete="off"
    spellcheck="false"
    placeholder="Not set"
    value={row.value}
    aria-invalid={row.errorField === "value" ? "true" : undefined}
    aria-describedby={row.errorField === "value" ? errorId : undefined}
    oninput={(e) => oninput("value", e.currentTarget.value)}
    onkeydown={keydown}
  />
  <button
    type="button"
    class="bin"
    aria-label={label ? `Remove ${label}` : "Remove new detail"}
    onclick={onremove}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
    </svg>
  </button>
  <p role="alert" id={errorId}>{row.error}</p>
</li>

<style>
  li {
    display: grid;
    grid-template-columns: subgrid;
    grid-column: 1 / -1;
    row-gap: var(--sh-space-1);
  }
  input {
    width: 100%;
    min-width: 0;
  }
  .bin {
    display: grid;
    place-items: center;
    width: var(--sh-control);
    padding: 0;
    border-color: transparent;
    background: transparent;
    color: var(--sh-muted);
  }
  .bin:hover {
    color: var(--sh-heading);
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
    margin: 0;
  }
</style>
