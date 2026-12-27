<!-- my-details PRD §6: one detail: Name, Value, the bin, and what is wrong with them. -->
<script lang="ts">
  import { cleanDetailText, DETAIL_LIMITS } from "@/tracker/details";
  import type { DetailsList } from "./list.svelte";
  import { isNewRow, type FieldName, type Row } from "./rows.svelte";

  type Props = {
    row: Row;
    list: DetailsList;
    onremove: (row: Row) => void;
  };
  let { row, list, onremove }: Props = $props();

  const uid = $props.id();
  const called = $derived(row.saved ?? (cleanDetailText(row.name) || null));
  const removeName = $derived(`Remove ${called ?? "new detail"}`);
  const fields: FieldName[] = ["name", "value"];
  const errorOf = (field: FieldName) =>
    field === "name" ? row.nameError : row.valueError;

  // A blur that leaves the field focused is the window losing focus.
  function blur(e: FocusEvent) {
    if (document.activeElement !== e.currentTarget) list.commit(row);
  }

  function focusout(e: FocusEvent & { currentTarget: HTMLElement }) {
    if (e.target === document.activeElement) return;
    const to = e.relatedTarget as Element | null;
    if (!e.currentTarget.contains(to))
      list.leave(row, !to?.closest("[data-row]"));
  }

  function keydown(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    list.commit(row, true);
  }
</script>

<div onfocusin={() => list.focus(row)} onfocusout={focusout}>
  <div class="detail-grid">
    {#each fields as field (field)}
      <input
        aria-label={field === "name"
          ? "Name"
          : row.saved === null
            ? "Value"
            : `${row.saved} value`}
        placeholder={field === "value" ? "Not set" : undefined}
        maxlength={DETAIL_LIMITS[field]}
        autocomplete="off"
        spellcheck="false"
        bind:value={() => row[field], (text) => list.input(row, field, text)}
        aria-invalid={errorOf(field) ? "true" : undefined}
        aria-describedby={errorOf(field) ? `${uid}-${field}` : undefined}
        onblur={blur}
        onkeydown={keydown}
      />
    {/each}
    <!-- An unsaved row is dropped by its bin: leaving a field for it must not save the row first. -->
    <button
      type="button"
      class="quiet bin"
      aria-label={removeName}
      title={removeName}
      onmousedown={(e) => isNewRow(row) && e.preventDefault()}
      onclick={() => onremove(row)}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
      </svg>
    </button>
  </div>
  {#each fields as field (field)}
    {#if errorOf(field)}
      <p role="alert" id={`${uid}-${field}`}>{errorOf(field)}</p>
    {/if}
  {/each}
</div>

<style>
  input {
    width: 100%;
    min-width: 0;
  }
  .bin {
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
    margin: var(--sh-space-2) 0 0;
  }
</style>
