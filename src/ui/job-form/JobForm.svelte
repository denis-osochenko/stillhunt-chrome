<!-- add-page HLD §5, board HLD §8.5, §10: the add form: job band, body (scrolls) and a fixed footer. -->
<script lang="ts">
  import { tick } from "svelte";
  import Notice from "@/ui/kit/Notice.svelte";
  import StatusPill from "@/ui/kit/StatusPill.svelte";
  import StatusPicker from "@/ui/statuses/StatusPicker.svelte";
  import type { WriteOutcome } from "@/service/contract/outcomes";
  import { FIELD_LIMITS } from "@/tracker/rows";
  import type { RowRef } from "@/tracker/types";
  import { rowRefOf } from "./controller.svelte";
  import type { Field, JobFormController } from "./types";

  let {
    ctl,
    duplicateHint,
    onDone,
    onOpenSheet,
    openLabel,
    onlist,
  }: {
    ctl: JobFormController;
    /** What to do about a job that is already there: it depends on the place and the storage. */
    duplicateHint: string;
    /** Called after a row was written or queued. */
    onDone?: (outcome: WriteOutcome, ref: RowRef | null) => void;
    /** Opens the tracker from the duplicate notice; the button reads `openLabel`. */
    onOpenSheet?: () => void;
    openLabel?: string;
    /** The status list opened or closed. */
    onlist?: (open: boolean) => void;
  } = $props();
  let company = $state<HTMLInputElement>();
  let notes = $state<HTMLTextAreaElement>();

  // Company has focus whenever the form (re)appears.
  $effect(() => company?.focus());

  const input = (name: Field) => (e: Event) =>
    ctl.setField(name, (e.currentTarget as HTMLInputElement).value);
  const submit = async () => {
    const r = await ctl.submit();
    if (r) onDone?.(r.outcome, rowRefOf(r.outcome));
  };
  const onEnter = (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      void submit();
    }
  };
  const openNotes = async () => {
    ctl.openNotes();
    await tick();
    notes?.focus();
  };
  const duplicate = $derived(ctl.status.kind === "duplicate");
  const dup = $derived(ctl.duplicateRow);
  const adding = $derived(ctl.status.kind === "adding");
</script>

<form
  onsubmit={(e) => {
    e.preventDefault();
    void submit();
  }}
>
  <!-- The job is the headline: three lines in the brand band, under the header. -->
  <div class="band">
    <div class="line company-line">
      <label for="pf-company" class="sr-only">Company</label>
      <input
        id="pf-company"
        class="company"
        placeholder="Company"
        bind:this={company}
        value={ctl.form.company}
        oninput={input("company")}
        onkeydown={onEnter}
        required
        aria-required="true"
        maxlength={FIELD_LIMITS.company}
      />
      <span class="caption" aria-hidden="true">Required</span>
    </div>
    <div class="line">
      <label for="pf-title" class="sr-only">Title</label>
      <input
        id="pf-title"
        class="title"
        placeholder="Job title, as the posting names it"
        value={ctl.form.title}
        oninput={input("title")}
        onkeydown={onEnter}
        maxlength={FIELD_LIMITS.title}
      />
    </div>
    <div class="line link-line">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
        <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
      </svg>
      <label for="pf-link" class="sr-only">Link</label>
      <input
        id="pf-link"
        class="link-input"
        value={ctl.form.link}
        oninput={input("link")}
        onkeydown={onEnter}
        maxlength={FIELD_LIMITS.link}
      />
    </div>
  </div>

  <div class="body">
    <!-- Not a live region: the popup's single one announces the outcome. -->
    {#if duplicate}
      <Notice title="Already in your tracker">
        <div class="dup">
          {#if dup}
            <div class="dup-row">
              {#if dup.label !== ""}
                <StatusPill label={dup.label} tone={dup.tone} />
              {/if}
              {#if dup.added !== ""}
                <span class="caption">added {dup.added}</span>
              {/if}
            </div>
          {/if}
          <p class="dup-hint">{duplicateHint}</p>
          {#if onOpenSheet}
            <button type="button" class="link" onclick={() => onOpenSheet()}>
              {openLabel}
            </button>
          {/if}
        </div>
      </Notice>
    {/if}

    <div class="pair">
      <div class="field">
        <StatusPicker
          id="pf-status"
          label="Status"
          query={ctl.query}
          describedby={ctl.newStatusNote === "" ? undefined : "pf-new-status"}
          onpick={ctl.pickStatus}
          onopenchange={onlist}
        />
      </div>
      <div class="field">
        <label for="pf-salary">Salary</label>
        <input
          id="pf-salary"
          placeholder="e.g. 90–110k"
          value={ctl.form.salary}
          oninput={input("salary")}
          onkeydown={onEnter}
          maxlength={FIELD_LIMITS.salary}
        />
      </div>
    </div>
    {#if ctl.newStatusNote !== ""}
      <p id="pf-new-status" class="new-status">{ctl.newStatusNote}</p>
    {/if}

    {#if ctl.notesOpen}
      <div class="field">
        <label for="pf-notes">Notes</label>
        <textarea
          id="pf-notes"
          bind:this={notes}
          rows="3"
          value={ctl.form.notes}
          oninput={input("notes")}
          maxlength={FIELD_LIMITS.notes}></textarea>
      </div>
    {:else}
      <button type="button" class="quiet add-note" onclick={openNotes}>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M12 5v14M5 12h14" />
        </svg>
        Add a note
      </button>
    {/if}
  </div>

  <!-- Above the footer, outside the scrolling body, so it is always in view; after the fields in tab order. -->
  {#if ctl.status.kind === "failed"}
    <div class="fail">
      <p>{ctl.status.text}</p>
      <button type="button" class="link" onclick={() => void submit()}>
        Try again
      </button>
    </div>
  {/if}

  <footer class="pp-footer">
    <button type="button" disabled={adding} onclick={() => ctl.clear()}>
      Clear
    </button>
    <button type="submit" class="primary" disabled={!ctl.canSubmit}>
      {adding ? "Adding…" : "Add to tracker"}
    </button>
  </footer>
</form>

<style>
  form {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  /* The brand band: the lines are inputs without a box, so only a bottom rule marks each. */
  .band {
    display: flex;
    flex-direction: column;
    padding: 0 var(--sh-space-4) var(--sh-space-4);
    background: var(--sh-bar);
  }
  .line {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
    border-bottom: 1px solid var(--sh-bar-line);
  }
  .line input,
  .line input:focus-visible {
    flex: 1;
    width: auto;
    min-width: 0;
    min-height: 0;
    padding: var(--sh-space-2) 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
    outline: none;
    text-overflow: ellipsis;
  }
  .line input::placeholder {
    color: var(--sh-bar-muted);
  }
  /* The rule is the focus indicator: no box ring. */
  /* 2px rule without moving the lines below: 1px border plus a 1px shadow. */
  .line:focus-within {
    border-bottom-color: var(--sh-bar-text);
    box-shadow: 0 1px 0 var(--sh-bar-text);
  }
  /* Company's rule is 2px while empty (the required cue), focused or invalid. */
  .company-line:has(input:placeholder-shown) {
    border-bottom-color: var(--sh-bar-muted);
    box-shadow: 0 1px 0 var(--sh-bar-muted);
  }
  .company-line:focus-within {
    border-bottom-color: var(--sh-bar-text);
    box-shadow: 0 1px 0 var(--sh-bar-text);
  }
  .company-line:has(:global(input[aria-invalid="true"])) {
    border-bottom-color: var(--sh-dawn);
    box-shadow: 0 1px 0 var(--sh-dawn);
  }
  input.company {
    min-height: var(--sh-control);
    font-size: var(--sh-text-headline);
    font-weight: var(--sh-weight-bold);
    color: var(--sh-bar-text);
  }
  input.title {
    font-size: var(--sh-text-md);
    color: var(--sh-bar-muted);
  }
  input.link-input {
    font-size: var(--sh-text-sm);
    color: var(--sh-bar-icon);
  }
  .band .caption {
    flex: none;
    font-size: var(--sh-text-xs);
    color: var(--sh-bar-muted);
  }
  .link-line svg {
    flex: none;
    width: 16px;
    height: 16px;
    fill: none;
    stroke: var(--sh-bar-icon);
    stroke-width: 2;
    stroke-linecap: round;
  }
  .body {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-4);
    padding: var(--sh-space-4) var(--sh-space-4) var(--sh-space-3);
    overflow: auto;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    min-width: 0;
  }
  label:not(.sr-only) {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  .caption {
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
  }
  .field input {
    width: 100%;
  }
  /* Sits with the fields it explains, not a full gap below them. */
  .new-status {
    margin: calc(var(--sh-space-2) * -1) 0 0;
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
  }
  .pair {
    display: grid;
    grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
    gap: var(--sh-space-3);
  }
  textarea {
    width: 100%;
  }
  .add-note {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: var(--sh-space-2);
    margin-left: calc(var(--sh-space-2) * -1);
    padding: 0 var(--sh-space-2);
    color: var(--sh-heading);
  }
  .add-note svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 2.4;
    stroke-linecap: round;
  }
  .dup {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sh-space-3);
    margin-top: var(--sh-space-3);
  }
  .dup-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sh-space-3);
  }
  .dup-hint {
    margin: 0;
    font-size: var(--sh-text-xs);
  }
  button.link {
    min-height: 0;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font-size: var(--sh-text-sm);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  button.link:hover:not(:disabled) {
    border: 0;
    background: none;
    text-decoration-thickness: 2px;
  }
  .fail {
    display: flex;
    align-items: baseline;
    gap: var(--sh-space-3);
    padding: var(--sh-space-3) var(--sh-space-4) 0;
    color: var(--sh-muted);
    font-size: var(--sh-text-sm);
    background: var(--sh-surface);
  }
  .fail p {
    flex: 1;
    margin: 0;
  }
  .fail button.link {
    color: var(--sh-heading);
  }
</style>
