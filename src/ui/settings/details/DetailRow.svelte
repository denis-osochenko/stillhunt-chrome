<!-- One detail: Name, Value, the remove button and the row's error (my-details PRD §6). -->
<script lang="ts">
  import type { Field, How, Row } from "./controller.svelte";

  type Props = {
    row: Row;
    onType: (field: Field, text: string) => void;
    onCommit: (field: Field, how: How) => void;
    onRemove: () => void;
  };
  let { row, onType, onCommit, onRemove }: Props = $props();

  const errorId = $derived(`detail-${row.id}-error`);
  const invalid = (field: Field) =>
    row.error?.field === field ? "true" : undefined;
  const described = (field: Field) =>
    row.error?.field === field ? errorId : undefined;

  let item: HTMLElement;

  // A row or an error that appears or goes must not move the button being
  // clicked: while a pointer is down, leaving waits until just after the click.
  let pointerDown = false;
  let waiting: (() => void)[] = [];

  function released(): void {
    pointerDown = false;
    const run = waiting;
    waiting = [];
    if (run.length > 0) setTimeout(() => run.forEach((f) => f()), 0);
  }

  function leave(e: FocusEvent): void {
    const target = e.target as HTMLElement;
    const field = target.dataset.field as Field | undefined;
    const to = e.relatedTarget as Node | null;
    const outside = to === null || !item.contains(to);
    // Still the active element: the window lost focus, not the field.
    if (document.activeElement === target) {
      if (field && row.saved) onCommit(field, "leaveField");
      return;
    }
    // From the remove button, only leaving a new row matters.
    if (!field && (row.saved !== null || !outside)) return;
    const commit = onCommit;
    const act = () =>
      commit(field ?? "name", outside ? "leaveRow" : "leaveField");
    if (pointerDown) waiting.push(act);
    else act();
  }

  function keydown(field: Field, e: KeyboardEvent): void {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    onCommit(field, "enter");
  }
</script>

<svelte:window
  onpointerdowncapture={(e) => (pointerDown = e.button === 0)}
  onpointerupcapture={released}
  onpointercancelcapture={released}
  oncontextmenucapture={released}
/>

<li bind:this={item} data-row={row.id} onfocusout={leave}>
  <input
    data-field="name"
    aria-label="Name"
    autocomplete="off"
    value={row.name}
    aria-invalid={invalid("name")}
    aria-describedby={described("name")}
    oninput={(e) => onType("name", e.currentTarget.value)}
    onkeydown={(e) => keydown("name", e)}
  />
  <input
    data-field="value"
    aria-label={row.saved ? `${row.saved.name} value` : "Value"}
    placeholder="Not set"
    autocomplete="off"
    value={row.value}
    aria-invalid={invalid("value")}
    aria-describedby={described("value")}
    oninput={(e) => onType("value", e.currentTarget.value)}
    onkeydown={(e) => keydown("value", e)}
  />
  <button
    type="button"
    class="quiet remove"
    aria-label={row.saved ? `Remove ${row.saved.name}` : "Remove new detail"}
    onclick={onRemove}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  </button>
  <p role="alert" id={errorId}>{row.error?.text}</p>
</li>

<style>
  li {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr) var(--sh-control);
    gap: 0 var(--sh-space-2);
  }
  input {
    min-width: 0;
  }
  .remove {
    display: grid;
    place-items: center;
    width: var(--sh-control);
    height: var(--sh-control);
    padding: 0;
  }
  svg {
    width: 18px; /* style-ok: icon glyph size */
    height: 18px; /* style-ok: icon glyph size */
  }
  p {
    grid-column: 1 / -1;
    margin: var(--sh-space-1) 0 0;
  }
</style>
