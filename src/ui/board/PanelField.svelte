<!-- board HLD §7 Panel: one editable cell. Saves on blur and Enter (one-line) when changed; shows the formula, conflict and error states (PRD §7.3). -->
<script lang="ts">
  import { untrack } from "svelte";
  import type { EditResult } from "./edits";
  import {
    CONFLICT_NOTE,
    DUPLICATE,
    FORMULA_NOTE,
    isHttp,
  } from "./panel-logic";
  import Notice from "../kit/Notice.svelte";
  import { DUPLICATE_HINT } from "../job-form/types";

  let {
    label,
    note = "",
    value,
    area = false,
    band = false,
    limit,
    readonly = false,
    formula = false,
    required = false,
    check,
    save,
    useMine,
    link = false,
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
    required?: boolean;
    /** A reason not to save the text, `DUPLICATE`, or null. */
    check?: (text: string) => string | null;
    /** `expected` is the value the edit started from (PRD §7.3 Conflict). */
    save: (text: string, expected: string, at?: string) => Promise<EditResult>;
    useMine: (text: string) => Promise<EditResult>;
    /** Shows Open ↗ for an http(s) value. */
    link?: boolean;
  } = $props();

  const uid = $props.id();
  let draft = $state(untrack(() => value));
  /** The cell as it was when the edit began: sent as `expected`, so a sheet edit made meanwhile is a conflict. */
  let base = untrack(() => value);
  /** A save is in flight: the board's value is in motion (applied, then reverted on failure). */
  let busy = false;
  /** The field lost focus while a save was in flight: save again when it answers. */
  let again: typeof save | null = null;
  /** The last value seen: the field may outlive its row while a save answers. */
  let latest = untrack(() => value);
  $effect.pre(() => {
    latest = value;
  });
  let error = $state<string | null>(null);
  let mine = $state<string | null>(null);

  // A re-read updates the field while nothing is typed in it, focused or not; typed text is kept.
  $effect(() => {
    const v = value;
    untrack(() => {
      if (busy || v === base) return;
      if (draft === base) {
        draft = v;
        base = v;
      }
    });
  });

  async function send(go: () => Promise<EditResult>, text: string) {
    busy = true;
    let r: EditResult;
    let next: typeof save | null;
    try {
      r = await go();
    } finally {
      busy = false;
      next = again;
      again = null;
    }
    settle(r, text);
    // The row may have been re-keyed by this save (Company, Title): the follow-up goes to that key.
    if (next !== null) await commit(next, "key" in r ? r.key : undefined);
  }

  function settle(r: EditResult, text: string) {
    if ("ok" in r) {
      error = null;
      mine = null;
      base = text;
    } else if ("conflict" in r) {
      // Text typed while the save was in flight is the one to keep.
      mine = draft !== text && draft !== base ? draft : text;
      error = null;
      draft = r.conflict;
      base = r.conflict;
    } else error = r.error;
  }

  async function commit(using: typeof save = save, at?: string) {
    const text = draft;
    if (busy) {
      again = using;
      return;
    }
    if (text === base) return;
    if (text === latest) {
      base = text;
      return;
    }
    const bad =
      text.length > limit
        ? `Too long: ${limit} characters at most.`
        : (check?.(text) ?? null);
    if (bad !== null) {
      error = bad;
      return;
    }
    error = null;
    await send(() => using(text, base, at), text);
  }

  async function keepMine() {
    if (mine === null) return;
    const text = mine;
    await send(() => useMine(text), text);
  }

  const showValue = $derived(readonly || formula);
</script>

<div class="f" class:band class:area>
  <label for={uid} class:sr-only={band}>
    {label}{#if note !== ""}<span class="note"> · {note}</span>{/if}
  </label>
  {#if area}
    {#if showValue}
      <div class="plain" id={uid}>{value}</div>
    {:else}
      <textarea
        id={uid}
        bind:value={draft}
        aria-invalid={error !== null}
        onblur={() => {
          void commit();
        }}></textarea>
    {/if}
  {:else}
    <!-- The Link line: the text fades out at the right edge, Open ↗ sits after it (PRD §7.3). -->
    <div class="row" class:fade={link}>
      {#if showValue}
        <div class="plain" id={uid}>{value}</div>
      {:else}
        <input
          id={uid}
          bind:value={draft}
          aria-invalid={error !== null}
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
  {#if formula}<span class="hint">{FORMULA_NOTE}</span>{/if}
  {#if required && draft.trim() === ""}<span class="hint">Required</span>{/if}
  {#if mine !== null}
    <div class="conflict" role="status">
      <span class="hint">{CONFLICT_NOTE}</span>
      <span class="mine">{mine}</span>
      <button type="button" onclick={() => void keepMine()}>Use my text</button>
    </div>
  {/if}
  {#if error === DUPLICATE}
    <Notice title="Already in your tracker" role="alert">
      <p class="dup">{DUPLICATE_HINT}</p>
    </Notice>
  {:else if error !== null}<p class="err" role="alert">{error}</p>{/if}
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
