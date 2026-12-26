<!-- my-details HLD §6: one editable row, its fields, its remove button and its error. -->
<script lang="ts">
  import { DETAIL_NAME_MAX, DETAIL_VALUE_MAX } from "@/tracker/details";
  import type { CommitReason } from "./controller.svelte";
  import type { Row } from "./detail-row.svelte";

  let {
    row,
    oncommit,
    onremove,
  }: {
    row: Row;
    /** `to` is what takes the focus when a field is left. */
    oncommit: (reason: CommitReason, to: EventTarget | null) => void;
    onremove: () => void;
  } = $props();

  let fields = $state<HTMLDivElement>();
  const errorId = $derived(`detail-error-${row.id}`);

  function onblur(e: FocusEvent) {
    const to = e.relatedTarget;
    const stays = to instanceof Node && fields?.contains(to);
    oncommit(stays ? "move" : "leave", to);
  }
  function onkeydown(e: KeyboardEvent) {
    // Enter that ends an IME composition is not a save.
    if (e.key === "Enter" && !e.isComposing) oncommit("enter", null);
  }
  const invalid = (field: "name" | "value") =>
    row.wrong === field ? "true" : undefined;
  const described = $derived(row.error === "" ? undefined : errorId);
</script>

<div class="fields" bind:this={fields}>
  <input
    aria-label="Name"
    aria-invalid={invalid("name")}
    aria-describedby={described}
    maxlength={DETAIL_NAME_MAX}
    autocomplete="off"
    bind:value={row.name}
    {onblur}
    {onkeydown}
  />
  <input
    aria-label={row.saved ? `${row.saved.name} value` : "Value"}
    aria-invalid={invalid("value")}
    aria-describedby={described}
    maxlength={DETAIL_VALUE_MAX}
    autocomplete="off"
    placeholder="Not set"
    bind:value={row.value}
    {onblur}
    {onkeydown}
  />
  <button
    type="button"
    class="quiet"
    aria-label={row.saved ? `Remove ${row.saved.name}` : "Remove new detail"}
    onclick={onremove}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 7h16M10 11v6M14 11v6M9 7V4h6v3M6 7l1 13h10l1-13" />
    </svg>
  </button>
</div>
<p role="alert" id={errorId}>{row.error}</p>

<style>
  /* Name and Value stay side by side at every width. */
  .fields {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr) var(--sh-control);
    gap: var(--sh-space-2);
  }
  input {
    width: 100%;
    min-width: 0;
    text-overflow: ellipsis;
  }
  button {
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
  p {
    margin: var(--sh-space-1) 0 0;
  }
</style>
