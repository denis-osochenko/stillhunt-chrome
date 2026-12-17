<!-- add-page HLD §5: the add form: body (scrolls) and a fixed footer. -->
<script lang="ts">
  import { tick } from "svelte";
  import Notice from "../kit/Notice.svelte";
  import StatusPill from "../kit/StatusPill.svelte";
  import { type Field, type createPopup } from "./controller.svelte";

  let { ctl }: { ctl: ReturnType<typeof createPopup> } = $props();
  let company = $state<HTMLInputElement>();
  let notes = $state<HTMLTextAreaElement>();

  // Company has focus whenever the form (re)appears.
  $effect(() => company?.focus());

  const input = (name: Field) => (e: Event) =>
    ctl.setField(name, (e.currentTarget as HTMLInputElement).value);
  const onEnter = (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      void ctl.submit();
    }
  };
  const openNotes = async () => {
    ctl.openNotes();
    await tick();
    notes?.focus();
  };
  const tone = $derived(ctl.statusTone(ctl.form.status));
  const duplicate = $derived(ctl.status.kind === "duplicate");
  const dup = $derived(ctl.duplicateRow);
  const dupHint = $derived(
    `To add a different role at ${ctl.form.company.trim()}, change the title. To update this one, edit its row.`,
  );
  const adding = $derived(ctl.status.kind === "adding");
</script>

<form
  onsubmit={(e) => {
    e.preventDefault();
    void ctl.submit();
  }}
>
  <div class="body">
    <div class="field">
      <div class="label-row">
        <label for="pf-company">Company</label>
        <span class="caption">Required</span>
      </div>
      <input
        id="pf-company"
        class="company"
        bind:this={company}
        value={ctl.form.company}
        oninput={input("company")}
        onkeydown={onEnter}
        required
        aria-required="true"
        maxlength="200"
      />
    </div>
    <div class="field">
      <label for="pf-title">Title</label>
      <input
        id="pf-title"
        placeholder="Role, as the posting names it"
        value={ctl.form.title}
        oninput={input("title")}
        onkeydown={onEnter}
        maxlength="200"
      />
    </div>

    <!-- Not a live region: the popup's single one announces the outcome. -->
    {#if duplicate}
      <Notice title="Already in your tracker">
        <div class="dup">
          {#if dup}
            <div class="dup-row">
              {#if dup.label !== "" && dup.tone}
                <StatusPill label={dup.label} tone={dup.tone} />
              {/if}
              {#if dup.added !== ""}
                <span class="caption">added {dup.added}</span>
              {/if}
            </div>
          {/if}
          <p class="dup-hint">{dupHint}</p>
          <button
            type="button"
            class="link"
            onclick={() => void ctl.openSheet()}>Open row in sheet</button
          >
        </div>
      </Notice>
    {/if}

    <!-- Below a duplicate notice the rest of the form reads as inactive. -->
    <div class="rest" class:dim={duplicate}>
      <div class="field">
        <label for="pf-link">Link</label>
        <span class="box">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
            <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
          </svg>
          <input
            id="pf-link"
            value={ctl.form.link}
            oninput={input("link")}
            onkeydown={onEnter}
            maxlength="2000"
          />
        </span>
      </div>

      <div class="pair">
        <div class="field">
          <label for="pf-status">Status</label>
          <span class="sel">
            {#if tone}
              <span
                class="dot {tone}"
                data-testid="status-dot"
                aria-hidden="true"
              ></span>
            {/if}
            <select
              id="pf-status"
              class:dotted={tone !== null}
              value={ctl.form.status}
              onchange={input("status")}
            >
              <option value=""></option>
              {#each ctl.labels as l (l)}
                <option value={l} selected={l === ctl.form.status}>{l}</option>
              {/each}
            </select>
          </span>
        </div>
        <div class="field">
          <label for="pf-salary">Salary</label>
          <input
            id="pf-salary"
            placeholder="e.g. 90–110k"
            value={ctl.form.salary}
            oninput={input("salary")}
            onkeydown={onEnter}
            maxlength="200"
          />
        </div>
      </div>

      {#if ctl.notesOpen}
        <div class="field">
          <label for="pf-notes">Notes</label>
          <textarea
            id="pf-notes"
            bind:this={notes}
            rows="3"
            value={ctl.form.notes}
            oninput={input("notes")}
            maxlength="5000"></textarea>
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
  </div>

  <!-- Above the footer, outside the scrolling body, so it is always in view; after the fields in tab order. -->
  {#if ctl.status.kind === "failed"}
    <div class="fail">
      <p>{ctl.status.text}</p>
      <button type="button" class="link" onclick={() => void ctl.submit()}
        >Try again</button
      >
    </div>
  {/if}

  <footer class="pp-footer">
    <button
      type="button"
      class="quiet"
      disabled={adding}
      onclick={() => ctl.clear()}>Clear</button
    >
    <button type="submit" class="primary" disabled={!ctl.canSubmit}
      >{adding ? "Adding…" : "Add to tracker"}</button
    >
  </footer>
</form>

<style>
  form {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .body {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-4);
    padding: var(--sh-space-5) var(--sh-space-4) var(--sh-space-4);
    overflow: auto;
  }
  .rest {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-4);
  }
  .rest.dim {
    opacity: 0.5;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    min-width: 0;
  }
  label {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  .label-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }
  .caption {
    font-size: var(--sh-text-xs);
    color: var(--sh-muted);
  }
  input,
  select {
    width: 100%;
    min-height: var(--sh-control-lg);
  }
  input.company {
    min-height: 48px;
    font-size: var(--sh-text-lg);
    font-weight: var(--sh-weight-semibold);
  }
  /* The Link box carries the focus of the input inside it. */
  .box {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
    min-height: var(--sh-control-lg);
    padding: 0 var(--sh-space-3);
    border: 1px solid var(--sh-field-line);
    border-radius: var(--sh-radius);
    background: var(--sh-field);
  }
  .box:focus-within {
    border-color: var(--sh-focus);
    box-shadow: 0 0 0 3px var(--sh-focus-halo);
  }
  .box svg {
    flex: none;
    width: 16px;
    height: 16px;
    fill: none;
    stroke: var(--sh-muted);
    stroke-width: 2;
    stroke-linecap: round;
  }
  .box input,
  .box input:focus-visible {
    flex: 1;
    min-width: 0;
    min-height: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
    text-overflow: ellipsis;
  }
  .pair {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sh-space-3);
  }
  .sel {
    position: relative;
    display: block;
  }
  .dot {
    position: absolute;
    left: var(--sh-space-3);
    top: 50%;
    width: 8px;
    height: 8px;
    transform: translateY(-50%);
    border-radius: 50%;
    pointer-events: none;
    background: var(--sh-tone-quiet-dot);
  }
  .dot.progress {
    background: var(--sh-tone-progress-dot);
  }
  .dot.offer {
    background: var(--sh-tone-offer-dot);
  }
  .dot.closed {
    background: var(--sh-tone-closed-dot);
  }
  select.dotted {
    padding-left: calc(var(--sh-space-3) + var(--sh-space-4));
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
