<!-- The panel's dates line (PRD §7.3): Added and Updated, with a pencil that sets Updated on through a date picker. -->
<script lang="ts">
  import { tick } from "svelte";
  import { todayLocal } from "@/tracker/dates";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import type { LocalDate, TrackerRow } from "@/tracker/types";
  import { MIN_UPDATED, canSetUpdated, pickedDate } from "./cell-rules";
  import { claimEscape } from "../shared/escape";
  import { dateText } from "./panel-text";

  let {
    row,
    snapshot,
    onpick,
  }: {
    row: TrackerRow;
    snapshot: TrackerSnapshot | null;
    onpick: (date: LocalDate) => void;
  } = $props();
  const added = $derived(row.addedOn);
  const updated = $derived(row.updatedOn);
  // The pencil shows only when the sheet takes a hand-set Updated on.
  const editable = $derived(canSetUpdated(snapshot, row));

  let picking = $state(false);
  // Read when the field opens: the latest date it offers.
  let today = $state<LocalDate>("");
  let typed = false;
  let input = $state<HTMLInputElement>();
  let pencil = $state<HTMLButtonElement>();

  async function open() {
    today = todayLocal(new Date());
    picking = true;
    typed = false;
    await tick();
    input?.focus();
    // Opens the calendar at once; not every browser has it, and it needs the click's activation.
    try {
      input?.showPicker?.();
    } catch {
      /* the focused field still takes a typed date */
    }
  }

  async function done(save: boolean) {
    if (!picking) return;
    const date = save ? pickedDate(input?.value ?? "", today) : null;
    picking = false;
    if (date !== null && date !== updated) onpick(date);
    await tick();
    pencil?.focus();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      // Esc is the field's: the panel stays open.
      claimEscape(e);
      void done(false);
    } else if (e.key === "Enter") {
      e.preventDefault();
      void done(true);
    } else typed = true;
  }

  // A pick in the calendar saves at once; a typed date waits for Enter or leaving the field.
  const onchange = () => {
    if (!typed) void done(true);
  };
</script>

{#if added || updated || editable}
  <p class="dates">
    {#if added}<span>Added {dateText(added)}</span>{/if}
    {#if added && (updated || editable)}<span aria-hidden="true">·</span>{/if}
    {#if picking}
      <label class="pick">
        Updated
        <input
          bind:this={input}
          type="date"
          value={updated ?? ""}
          min={MIN_UPDATED}
          max={today}
          {onkeydown}
          {onchange}
          onblur={() => done(true)}
        />
      </label>
    {:else if updated || editable}
      <span>Updated {updated ? dateText(updated) : "—"}</span>
      {#if editable}
        <button
          bind:this={pencil}
          type="button"
          class="pen"
          aria-label="Change updated date"
          title="Change updated date"
          onclick={open}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z" />
            <path d="M14 8l2 2" />
          </svg>
        </button>
      {/if}
    {/if}
  </p>
{/if}

<style>
  .dates {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sh-space-1);
    margin: 0;
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
  }
  .pen {
    display: grid;
    place-items: center;
    width: 28px; /* style-ok: small icon button in a text line */
    min-height: 28px; /* style-ok: small icon button in a text line */
    margin: 0;
    padding: 0;
    background: transparent;
    border-color: transparent;
    border-radius: var(--sh-radius-sm);
    color: var(--sh-label);
  }
  .pen:hover:not(:disabled) {
    background: var(--sh-hover);
    border-color: transparent;
    color: var(--sh-heading);
  }
  .pen svg {
    width: 16px; /* style-ok: icon glyph size */
    height: 16px; /* style-ok: icon glyph size */
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .pick {
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-2);
  }
  .pick input {
    min-height: 28px; /* style-ok: fits the text line */
    font-size: var(--sh-text-xs);
  }
</style>
