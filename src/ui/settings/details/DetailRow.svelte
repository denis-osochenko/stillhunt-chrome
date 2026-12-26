<!-- One detail: Name, Value and the remove button, or plain text on a view-only sheet. -->
<script lang="ts">
  import { DETAIL_LIMITS } from "@/tracker/details";
  import type { Field } from "./controller.svelte";
  import type { Row } from "./rows";

  let {
    row,
    writable,
    ontype,
    oncommit,
    onremove,
    onleave,
  }: {
    row: Row;
    writable: boolean;
    ontype: (field: Field, text: string) => void;
    oncommit: (field: Field, enter: boolean) => void;
    onremove: () => void;
    /** Focus left the row. */
    onleave: () => void;
  } = $props();

  let element = $state<HTMLDivElement>();

  const typed = (field: Field) => (e: Event) =>
    ontype(field, (e.currentTarget as HTMLInputElement).value);
  const onkeydown = (field: Field) => (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.isComposing) oncommit(field, true);
  };

  function focusout() {
    // Asked once focus has settled: a blurred window leaves it on the field.
    setTimeout(() => {
      if (element?.isConnected && !element.contains(document.activeElement))
        onleave();
    });
  }
</script>

<div class="detail" data-row={row.id} bind:this={element} onfocusout={focusout}>
  {#if writable}
    <input
      aria-label="Name"
      maxlength={DETAIL_LIMITS.name}
      value={row.nameDraft ?? row.saved ?? ""}
      aria-invalid={row.error !== ""}
      oninput={typed("name")}
      onblur={() => oncommit("name", false)}
      onkeydown={onkeydown("name")}
    />
    <input
      aria-label={row.saved === null ? "Value" : `${row.saved} value`}
      maxlength={DETAIL_LIMITS.value}
      placeholder="Not set"
      value={row.valueDraft ?? row.savedValue}
      oninput={typed("value")}
      onblur={() => oncommit("value", false)}
      onkeydown={onkeydown("value")}
    />
    <button
      type="button"
      class="remove"
      aria-label={`Remove ${row.saved ?? "new detail"}`}
      title="Remove"
      onclick={onremove}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3" />
      </svg>
    </button>
  {:else}
    <span class="name">{row.saved}</span>
    <span class="value" class:unset={row.savedValue === ""}>
      {row.savedValue || "Not set"}
    </span>
  {/if}
  <p class="error" role="alert">{row.error}</p>
</div>

<style>
  .detail {
    display: grid;
    grid-template-columns: var(--detail-columns);
    align-items: center;
    column-gap: var(--sh-space-2);
  }
  input {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    min-height: var(--sh-control);
    padding: 0 var(--sh-space-3);
  }
  .name,
  .value {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .name {
    font-weight: var(--sh-weight-semibold);
  }
  .unset {
    color: var(--sh-muted);
  }
  .remove {
    display: grid;
    place-items: center;
    width: var(--sh-control);
    padding: 0;
  }
  svg {
    width: 16px; /* style-ok: icon glyph size */
    height: 16px; /* style-ok: icon glyph size */
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .error {
    grid-column: 1 / -1;
    margin: var(--sh-space-1) 0 0;
    font-size: var(--sh-text-sm);
    color: var(--sh-alert);
  }
</style>
