<!-- One editable detail: Name, Value, the bin and the row's error (my-details PRD §6). -->
<script lang="ts">
  import type { EditorRow } from "./editor.svelte";
  import { removeLabel, valueLabel } from "./detail-text";

  type Props = {
    row: EditorRow;
    onName: (text: string) => void;
    onValue: (text: string) => void;
    onCommit: (field: "name" | "value") => void;
    /** Focus left the row altogether. */
    onLeave: () => void;
    onRemove: (button: HTMLButtonElement) => void;
  };
  let { row, onName, onValue, onCommit, onLeave, onRemove }: Props = $props();

  const errorId = $derived(`detail-error-${row.id}`);

  function enter(e: KeyboardEvent, field: "name" | "value") {
    // An Enter that ends an input method's composition is not a commit.
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    onCommit(field);
  }

  function focusout(e: FocusEvent & { currentTarget: HTMLElement }) {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onLeave();
  }
</script>

<div class="detail" data-row={row.id} onfocusout={focusout}>
  <div class="detail-fields">
    <input
      aria-label="Name"
      maxlength="40"
      value={row.name}
      aria-invalid={row.error ? "true" : undefined}
      aria-describedby={errorId}
      oninput={(e) => onName(e.currentTarget.value)}
      onblur={() => onCommit("name")}
      onkeydown={(e) => enter(e, "name")}
    />
    <input
      aria-label={valueLabel(row.saved?.name ?? null)}
      maxlength="500"
      placeholder="Not set"
      value={row.value}
      oninput={(e) => onValue(e.currentTarget.value)}
      onblur={() => onCommit("value")}
      onkeydown={(e) => enter(e, "value")}
    />
    <!-- Mousedown must not blur a field: the line that blur brings up or takes away would move this button before the click lands. The click takes the focus itself. -->
    <button
      type="button"
      class="quiet bin"
      aria-label={removeLabel(row.saved?.name ?? row.name.trim())}
      onmousedown={(e) => e.preventDefault()}
      onclick={(e) => onRemove(e.currentTarget)}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v5M14 11v5" />
      </svg>
    </button>
  </div>
  <p role="alert" id={errorId}>{row.error}</p>
</div>

<style>
  .detail-fields {
    display: grid;
    grid-template-columns: 160px minmax(0, 1fr) var(--sh-control);
    gap: var(--sh-space-3);
  }
  input {
    min-width: 0;
    width: 100%;
  }
  .bin {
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
    margin: var(--sh-space-1) 0 0;
    font-size: var(--sh-text-sm);
    color: var(--sh-alert);
  }
  p:empty {
    margin: 0;
  }
</style>
