<!-- One detail: Name, Value and the bin, with what is wrong under them (my-details HLD §7). -->
<script lang="ts">
  import type { EditorRow, Field } from "./details-editor.svelte";

  type Props = {
    row: EditorRow;
    ontype: (field: Field, text: string) => void;
    onenter: () => void;
    onremove: () => void;
  };
  let { row, ontype, onenter, onremove }: Props = $props();
  const errorId = $derived(`detail-error-${row.id}`);
  const error = $derived(
    [row.nameError, row.valueError].filter(Boolean).join(" "),
  );

  function onkeydown(e: KeyboardEvent) {
    // Enter that ends an input method's composition is not a save.
    if (e.key === "Enter" && !e.isComposing) onenter();
  }
</script>

<div class="cells">
  <input
    id="detail-name-{row.id}"
    type="text"
    autocomplete="off"
    aria-label="Name"
    aria-invalid={row.nameError ? "true" : undefined}
    aria-describedby={row.nameError ? errorId : undefined}
    value={row.name}
    oninput={(e) => ontype("name", e.currentTarget.value)}
    {onkeydown}
  />
  <input
    id="detail-value-{row.id}"
    type="text"
    autocomplete="off"
    spellcheck="false"
    placeholder="Not set"
    aria-label={row.saved === null ? "Value" : `${row.saved} value`}
    aria-invalid={row.valueError ? "true" : undefined}
    aria-describedby={row.valueError ? errorId : undefined}
    value={row.value}
    oninput={(e) => ontype("value", e.currentTarget.value)}
    {onkeydown}
  />
  <button
    type="button"
    class="quiet remove"
    aria-label={row.saved === null ? "Remove" : `Remove ${row.saved}`}
    title="Remove"
    onclick={onremove}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 7h16" />
      <path d="M9 7V4.5h6V7" />
      <path d="M6 7l1 13h10l1-13" />
      <path d="M10 11v5.5" />
      <path d="M14 11v5.5" />
    </svg>
  </button>
</div>
<p role="alert" id={errorId}>{error}</p>

<style>
  .cells {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr) var(--sh-control);
    gap: var(--sh-space-2);
  }
  input {
    width: 100%;
    min-width: 0;
    text-overflow: ellipsis;
  }
  .remove {
    display: grid;
    place-items: center;
    padding: 0;
  }
  svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  [role="alert"]:not(:empty) {
    margin: var(--sh-space-2) 0;
  }
</style>
