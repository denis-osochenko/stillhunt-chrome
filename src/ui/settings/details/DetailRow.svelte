<!-- my-details HLD §7.2: one detail: its two fields, the remove button and the error under them. -->
<script lang="ts">
  import { DETAIL_LIMITS } from "@/tracker/details";
  import type { Field, ListRow } from "./details-list.svelte";

  let {
    row,
    oninput,
    oncommit,
    onleave,
    onremove,
  }: {
    row: ListRow;
    oninput: (field: Field, text: string) => void;
    /** A field was left, or Enter pressed in it. */
    oncommit: (field: Field) => void;
    /** Focus left the row. */
    onleave: () => void;
    onremove: () => void;
  } = $props();

  let bin = $state<HTMLButtonElement>();
  const errorId = $derived(`detail-error-${row.id}`);
  const invalid = (field: Field) => row.errorField === field || undefined;
  const described = (field: Field) =>
    row.errorField === field ? errorId : undefined;

  function blur(e: FocusEvent, field: Field) {
    // Removing a row not written yet must not write it first.
    if (row.saved === null && e.relatedTarget === bin) return;
    oncommit(field);
  }

  function keydown(e: KeyboardEvent, field: Field) {
    if (e.key === "Enter" && !e.isComposing) oncommit(field);
  }

  function focusout(e: FocusEvent & { currentTarget: HTMLElement }) {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onleave();
  }
</script>

<div class="row" onfocusout={focusout}>
  <input
    id="detail-name-{row.id}"
    type="text"
    aria-label="Name"
    maxlength={DETAIL_LIMITS.name}
    autocomplete="off"
    value={row.name}
    aria-invalid={invalid("name")}
    aria-describedby={described("name")}
    oninput={(e) => oninput("name", e.currentTarget.value)}
    onblur={(e) => blur(e, "name")}
    onkeydown={(e) => keydown(e, "name")}
  />
  <input
    type="text"
    aria-label={row.saved ? `${row.saved.name} value` : "Value"}
    maxlength={DETAIL_LIMITS.value}
    autocomplete="off"
    placeholder="Not set"
    value={row.value}
    aria-invalid={invalid("value")}
    aria-describedby={described("value")}
    oninput={(e) => oninput("value", e.currentTarget.value)}
    onblur={(e) => blur(e, "value")}
    onkeydown={(e) => keydown(e, "value")}
  />
  <button
    bind:this={bin}
    id="detail-remove-{row.id}"
    type="button"
    class="bin"
    aria-label={row.saved ? `Remove ${row.saved.name}` : "Remove"}
    onclick={onremove}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
    </svg>
  </button>
  {#if row.error}
    <p role="alert" id={errorId}>{row.error}</p>
  {/if}
</div>

<style>
  .row {
    display: grid;
    grid-template-columns: var(--details-columns);
    gap: var(--sh-space-2);
    align-items: center;
  }
  input {
    width: 100%;
    min-width: 0;
    margin: 0;
  }
  .bin {
    display: grid;
    place-items: center;
    width: var(--sh-control);
    height: var(--sh-control);
    margin: 0;
    padding: 0;
  }
  .bin svg {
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
    color: var(--sh-alert);
    font-size: var(--sh-text-sm);
  }
</style>
