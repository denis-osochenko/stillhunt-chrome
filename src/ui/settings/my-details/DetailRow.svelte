<!-- One detail in the My details section: Name, Value, a bin button and the row's error (my-details LLD §8.3). -->
<script lang="ts">
  import { NOT_SET } from "./detail-text";
  import type { Leave } from "./controller.svelte";
  import { keptNote, type Field, type Row } from "./detail-rows";

  type Props = {
    row: Row;
    ontype: (field: Field, text: string) => void;
    onenter: () => void;
    onleave: (field: Field | null, how: Leave) => void;
    onremove: () => void;
  };
  let { row, ontype, onenter, onleave, onremove }: Props = $props();

  const uid = $props.id();
  const label = $derived(row.saved?.name ?? "");
  let root: HTMLElement;

  const fieldOf = (el: EventTarget | null): Field | null =>
    el instanceof HTMLInputElement ? (el.name as Field) : null;

  function onfocusout(e: FocusEvent) {
    const how: Leave =
      // The window lost the focus, not the field.
      e.target === document.activeElement
        ? "window"
        : root.contains(e.relatedTarget as Node | null)
          ? "field"
          : "row";
    onleave(fieldOf(e.target), how);
  }
  function onkeydown(e: KeyboardEvent) {
    const field = fieldOf(e.target);
    if (e.key === "Enter" && !e.isComposing && field !== null)
      onleave(field, "enter");
  }
</script>

<li bind:this={root} onfocusin={onenter} {onfocusout}>
  <input
    name="name"
    autocomplete="off"
    aria-label="Name"
    data-row={row.id}
    value={row.name}
    readonly={row.kept.remove}
    oninput={(e) => ontype("name", e.currentTarget.value)}
    {onkeydown}
    aria-invalid={row.wrong === "name" ? "true" : undefined}
    aria-describedby={row.wrong === "name" ? `${uid}-error` : undefined}
  />
  <input
    name="value"
    autocomplete="off"
    aria-label={label ? `${label} value` : "Value"}
    placeholder={NOT_SET}
    value={row.value}
    readonly={row.kept.remove}
    oninput={(e) => ontype("value", e.currentTarget.value)}
    {onkeydown}
    aria-invalid={row.wrong === "value" ? "true" : undefined}
    aria-describedby={row.wrong === "value" ? `${uid}-error` : undefined}
  />
  <button
    class="quiet"
    type="button"
    aria-label={label ? `Remove ${label}` : "Remove"}
    onclick={onremove}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
    </svg>
  </button>
  <p role="alert" id="{uid}-error">{row.error}</p>
  <p class="note" aria-live="polite">{keptNote(row)}</p>
</li>

<style>
  li {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr) var(--sh-control);
    column-gap: var(--sh-space-2);
    align-items: center;
  }
  input {
    width: 100%;
    min-width: 0;
  }
  button {
    display: grid;
    place-items: center;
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
  }
  .note {
    margin: 0;
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
  }
</style>
