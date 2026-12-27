<!-- board HLD §7 Panel: one editable cell. Saves on blur and Enter (one-line) when changed; shows the formula, conflict and error states (PRD §7.3). -->
<script lang="ts">
  import { untrack } from "svelte";
  import type { EditResult } from "../state/edits";
  import { createFieldEdit, type CheckResult } from "./field-edit.svelte";
  import { fieldNotes } from "./panel-text";
  import { isHttp } from "../shared/http-link";
  import Notice from "@/ui/kit/Notice.svelte";

  let {
    label,
    note = "",
    value,
    area = false,
    band = false,
    limit,
    readonly = false,
    formula = false,
    typed = false,
    required = false,
    check,
    save,
    useMine,
    link = false,
    file = false,
  }: {
    label: string;
    /** The grey note after the label ("· your column"). */
    note?: string;
    /** The cell as the board shows it now. */
    value: string;
    area?: boolean;
    /** A line in the pine band: no visible label, no box. */
    band?: boolean;
    limit: number;
    /** View-only tracker: plain text. */
    readonly?: boolean;
    formula?: boolean;
    /** A number or date in the sheet: view-only, the formula note wins. */
    typed?: boolean;
    required?: boolean;
    /** A reason not to save the text, or null. */
    check?: (text: string) => CheckResult;
    /** `expected` is the value the edit started from (PRD §7.3 Conflict). */
    save: (text: string, expected: string, at?: string) => Promise<EditResult>;
    useMine: (text: string) => Promise<EditResult>;
    /** Shows Open ↗ for an http(s) value. */
    link?: boolean;
    /** The tracker is an Excel file: the notes say "file". */
    file?: boolean;
  } = $props();
  const notes = $derived(fieldNotes(file));

  const uid = $props.id();
  const edit = createFieldEdit({
    value: () => value,
    limit: untrack(() => limit),
    check: () => check,
    save: () => save,
    useMine: () => useMine,
  });
  $effect.pre(() => {
    const v = value;
    untrack(() => edit.sync(v));
  });
  const commit = () => edit.commit();

  const describedBy = $derived(
    [
      edit.mine !== null ? `${uid}-conflict` : null,
      edit.error !== null ? `${uid}-error` : null,
    ]
      .filter((x) => x !== null)
      .join(" ") || undefined,
  );
  const showValue = $derived(readonly || formula || typed);
  // A failed save can make the tracker read-only: what was typed stays on screen (Excel storage HLD §6).
  const shown = $derived(edit.unsaved ? edit.draft : value);
  // It is saved when the tracker can be changed again.
  let was = false;
  $effect(() => {
    const now = readonly;
    if (was && !now && untrack(() => edit.unsaved)) void commit();
    was = now;
  });
</script>

<div class="f" class:band class:area>
  <label for={uid} class:sr-only={band}>
    {label}{#if note !== ""}<span class="note"> · {note}</span>{/if}
  </label>
  {#if area}
    {#if showValue}
      <div class="plain" id={uid}>{shown}</div>
    {:else}
      <textarea
        id={uid}
        bind:value={edit.draft}
        aria-invalid={edit.error !== null}
        aria-required={required}
        aria-describedby={describedBy}
        onblur={() => {
          void commit();
        }}></textarea>
    {/if}
  {:else}
    <!-- The Link line: the text fades out at the right edge, Open ↗ sits after it (PRD §7.3). -->
    <div class="row" class:fade={link}>
      {#if showValue}
        <div class="plain" id={uid}>{shown}</div>
      {:else}
        <input
          id={uid}
          bind:value={edit.draft}
          aria-invalid={edit.error !== null}
          aria-describedby={describedBy}
          aria-required={required}
          placeholder={band ? label : undefined}
          onblur={() => {
            void commit();
          }}
          onkeydown={(e) => {
            if (e.key === "Enter") void commit();
          }}
        />
      {/if}
      {#if link && isHttp(value)}
        <a class="open" href={value} target="_blank" rel="noreferrer">Open ↗</a>
      {/if}
    </div>
  {/if}
  {#if formula}<span class="hint">{notes.formula}</span>{:else if typed}<span
      class="hint"
    >
      {notes.typed}
    </span>{/if}
  {#if required && edit.draft.trim() === ""}<span class="hint">
      Required
    </span>{/if}
  {#if edit.mine !== null}
    <div class="conflict" role="status" id="{uid}-conflict">
      <span class="hint">{notes.conflict}</span>
      <span class="mine">{edit.mine}</span>
      <button type="button" onclick={() => void edit.keepMine()}>
        Use my text
      </button>
    </div>
  {/if}
  {#if edit.duplicate}
    <Notice title="Already in your tracker" role="alert">
      <p class="dup" id="{uid}-error">{edit.error}</p>
    </Notice>
  {:else if edit.error !== null}<p class="err" id="{uid}-error" role="alert">
      {edit.error}
    </p>{/if}
</div>

<style>
  .f {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-1);
    min-width: 0;
  }
  .f.area {
    flex: 1;
    min-height: 0;
  }
  label {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  .note {
    font-weight: var(--sh-weight-regular);
    color: var(--sh-muted);
  }
  input,
  textarea {
    width: 100%;
    box-sizing: border-box;
  }
  textarea {
    flex: 1;
    min-height: 110px; /* style-ok: a few lines even when the panel is short */
  }
  .plain {
    min-height: var(--sh-control);
    display: flex;
    align-items: center;
    padding: 0 var(--sh-space-3);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    background: var(--sh-hover);
    border-radius: var(--sh-radius);
  }
  .area .plain {
    flex: 1;
    align-items: flex-start;
    padding: var(--sh-space-2) var(--sh-space-3);
  }
  .dup {
    margin: 0;
  }
  .hint {
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
  }
  .err {
    margin: 0;
    font-size: var(--sh-text-xs);
    color: var(--sh-alert);
  }
  .conflict {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-1);
    padding: var(--sh-space-2) var(--sh-space-3);
    border: 1px solid var(--sh-notice-line);
    background: var(--sh-notice-bg);
    color: var(--sh-notice-text);
    border-radius: var(--sh-radius);
    align-items: flex-start;
  }
  .conflict .hint {
    color: inherit;
    font-weight: var(--sh-weight-semibold);
  }
  .mine {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
    min-width: 0;
  }
  .row > input,
  .row > .plain {
    flex: 1;
    min-width: 0;
  }
  /* A link longer than the line dims out at its end; while typing it shows in full. */
  .fade > input:not(:focus),
  .fade > .plain {
    mask-image: linear-gradient(
      to right,
      #000 calc(100% - 48px),
      transparent
    ); /* style-ok: fade mask */
  }
  .fade > .plain {
    white-space: nowrap;
    overflow: hidden;
  }
  .open {
    flex: none;
    font-size: var(--sh-text-xs);
    color: inherit;
  }

  /* Band lines: transparent on the pine row, a rule underneath. */
  .band {
    border-bottom: 1px solid var(--sh-bar-line);
    padding: var(--sh-space-1) 0;
  }
  .band input,
  .band .plain {
    background: transparent;
    border: 0;
    border-radius: 0;
    padding: 0;
    color: var(--sh-bar-text);
    min-height: 32px; /* style-ok: a text line in the band */
  }
  .band .hint,
  .band .open {
    color: var(--sh-bar-muted);
  }
  .band .err {
    color: var(--sh-bar-text);
  }
  :global(.band-co) input,
  :global(.band-co) .plain {
    font-size: var(--sh-text-lg);
    font-weight: var(--sh-weight-bold);
  }
</style>
