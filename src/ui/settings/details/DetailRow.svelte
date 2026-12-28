<!-- my-details HLD §6: one detail in the Settings list: Name, Value and Remove. Rendering only; the rules live in editor.svelte.ts. -->
<script lang="ts">
  import { DETAIL_NAME_MAX, DETAIL_VALUE_MAX } from "@/tracker/details";
  import type { EditRow } from "./editor.svelte";

  let {
    row,
    ontype,
    oncommit,
    onremove,
  }: {
    row: EditRow;
    ontype: (field: "name" | "value", text: string) => void;
    oncommit: (o: { leaving?: boolean; asked?: boolean }) => void;
    onremove: () => void;
  } = $props();

  let fields = $state<HTMLDivElement>();
  const errorId = $derived(`detail-error-${row.key}`);

  // Every stop of the row reports where focus goes: the keyboard's way out is through Remove, the last one.
  function left(event: FocusEvent): void {
    const to = event.relatedTarget;
    oncommit({ leaving: !(to instanceof Node && fields?.contains(to)) });
  }
  function pressed(event: KeyboardEvent): void {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    oncommit({ asked: true });
  }
</script>

<li data-detail={row.key}>
  <div class="fields" bind:this={fields}>
    <input
      type="text"
      class="name"
      aria-label="Name"
      aria-invalid={row.error !== ""}
      aria-describedby={row.error !== "" ? errorId : undefined}
      autocomplete="off"
      spellcheck="false"
      maxlength={DETAIL_NAME_MAX}
      value={row.name}
      oninput={(e) => ontype("name", e.currentTarget.value)}
      onblur={left}
      onkeydown={pressed}
    />
    <input
      type="text"
      aria-label={row.saved === null ? "Value" : `${row.saved} value`}
      placeholder="Not set"
      autocomplete="off"
      spellcheck="false"
      maxlength={DETAIL_VALUE_MAX}
      value={row.value}
      oninput={(e) => ontype("value", e.currentTarget.value)}
      onblur={left}
      onkeydown={pressed}
    />
    <button
      type="button"
      class="remove"
      aria-label="Remove {row.saved ?? 'new detail'}"
      title="Remove"
      onblur={left}
      onclick={() => onremove()}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M4 7h16M10 11v6M14 11v6M9 7V4h6v3M6 7l1 13h10l1-13" />
      </svg>
    </button>
  </div>
  <p class="error" role="alert" id={errorId}>{row.error}</p>
</li>

<style>
  li {
    list-style: none;
  }
  /* Name and Value stay side by side at every width; the columns match the headings above the list. */
  .fields {
    display: grid;
    grid-template-columns: var(--detail-columns);
    gap: var(--sh-space-2);
    align-items: center;
  }
  input {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
  }
  .remove {
    display: grid;
    place-items: center;
    width: var(--sh-control);
    padding: 0;
    color: var(--sh-muted);
  }
  .remove:hover:not(:disabled) {
    color: var(--sh-heading);
  }
  .remove svg {
    width: 18px; /* style-ok: icon glyph size */
    height: 18px; /* style-ok: icon glyph size */
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .error {
    margin: var(--sh-space-1) 0 0;
    font-size: var(--sh-text-sm);
  }
</style>
