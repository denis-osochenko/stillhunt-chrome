<!-- add-page HLD §5: the add form: body (scrolls) and a fixed footer. -->
<script lang="ts">
  import { tick } from "svelte";
  import type { Field, createPopup } from "./controller.svelte";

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
  const dot = $derived(ctl.statusColor(ctl.form.status));
  const duplicate = $derived(ctl.status.kind === "duplicate");
  const adding = $derived(ctl.status.kind === "adding");
</script>

<form
  onsubmit={(e) => {
    e.preventDefault();
    void ctl.submit();
  }}
>
  <div class="body">
    <label class="row">
      <span class="cap">Company <small>(required)</small></span>
      <input
        class="co"
        bind:this={company}
        value={ctl.form.company}
        oninput={input("company")}
        onkeydown={onEnter}
        required
        aria-required="true"
        maxlength="200"
      />
    </label>
    <label class="row">
      <span class="cap">Title</span>
      <input
        class="ti"
        placeholder="Role, as the posting names it"
        value={ctl.form.title}
        oninput={input("title")}
        onkeydown={onEnter}
        maxlength="200"
      />
    </label>

    <!-- One fixed place for the outcome; it stays in the page when empty so screen readers announce changes. -->
    <div role="status" class="out" class:notice={duplicate}>
      {#if ctl.status.text !== ""}
        {#if duplicate}<span class="pp-dot amber" aria-hidden="true"
          ></span>{/if}
        <div class="msg">
          <p>{ctl.status.text}</p>
          {#if duplicate}
            <button
              type="button"
              class="pp-quiet inline"
              onclick={() => void ctl.openSheet()}>Open sheet</button
            >
          {:else if ctl.status.kind === "failed"}
            <button
              type="button"
              class="pp-quiet inline"
              onclick={() => void ctl.submit()}>Try again</button
            >
          {/if}
        </div>
      {/if}
    </div>
    {#if duplicate}
      <p class="hint">
        Change the company or title to add a different role. To update this one,
        edit its row in the sheet.
      </p>
    {/if}

    <label class="row">
      <span class="cap">Link</span>
      <span class="box">
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
          <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
        </svg>
        <input
          class="li"
          value={ctl.form.link}
          oninput={input("link")}
          onkeydown={onEnter}
          maxlength="2000"
        />
      </span>
    </label>

    <div class="pair">
      <label class="row">
        <span class="cap">Status</span>
        <span class="sel">
          {#if dot}
            <span
              class="pp-dot"
              data-testid="status-dot"
              style:background-color={dot}
              aria-hidden="true"
            ></span>
          {/if}
          <select
            class:dotted={dot !== null}
            value={ctl.form.status}
            onchange={input("status")}
          >
            <option value=""></option>
            {#each ctl.labels as l (l)}
              <option value={l} selected={l === ctl.form.status}>{l}</option>
            {/each}
          </select>
        </span>
      </label>
      <label class="row">
        <span class="cap">Salary</span>
        <input
          class="sa"
          placeholder="e.g. 90–110k"
          value={ctl.form.salary}
          oninput={input("salary")}
          onkeydown={onEnter}
          maxlength="200"
        />
      </label>
    </div>

    {#if ctl.notesOpen}
      <label class="row">
        <span class="cap">Notes</span>
        <textarea
          bind:this={notes}
          rows="3"
          value={ctl.form.notes}
          oninput={input("notes")}
          maxlength="5000"></textarea>
      </label>
    {:else}
      <button type="button" class="pp-quiet add-note" onclick={openNotes}>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M12 5v14M5 12h14" />
        </svg>
        Add a note
      </button>
    {/if}
  </div>

  <footer class="pp-footer">
    <button
      type="button"
      class="pp-quiet"
      disabled={adding}
      onclick={() => ctl.clear()}>Clear</button
    >
    <button
      type="submit"
      class="primary pp-footer-main"
      disabled={!ctl.canSubmit}>{adding ? "Adding…" : "Add to tracker"}</button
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
    gap: 14px;
    padding: 16px;
    overflow: auto;
  }
  .row {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .cap {
    font-size: 12px;
    color: var(--sh-muted);
  }
  .cap small {
    font-size: 11px;
  }
  input.co,
  input.ti {
    width: 100%;
    box-sizing: border-box;
    height: auto;
    border: 0;
    border-radius: 0;
    background: transparent;
    border-bottom: 1px solid var(--sh-field-line);
    padding: 4px 0 6px;
    font-size: 15px;
  }
  input.co {
    border-bottom-width: 1.5px;
    color: var(--sh-heading);
    font-size: 22px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .box {
    display: flex;
    align-items: center;
    gap: 8px;
    border: 1px solid var(--sh-field-line);
    border-radius: 8px;
    background: var(--sh-field);
    padding: 0 10px;
  }
  .box svg {
    flex: none;
    width: 14px;
    height: 14px;
    fill: none;
    stroke: var(--sh-muted);
    stroke-width: 2;
    stroke-linecap: round;
  }
  input.li {
    flex: 1;
    min-width: 0;
    border: 0;
    background: transparent;
    padding: 9px 0;
    height: auto;
    font-size: 13px;
  }
  .pair {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  .sel {
    position: relative;
    display: block;
  }
  .sel .pp-dot {
    position: absolute;
    left: 10px;
    top: 50%;
    margin-top: -4px;
    pointer-events: none;
  }
  select,
  input.sa,
  textarea {
    width: 100%;
    box-sizing: border-box;
    height: auto;
    border-radius: 8px;
    font-size: 14px;
  }
  select {
    padding: 9px 30px 9px 10px;
  }
  select.dotted {
    padding-left: 24px;
  }
  input.sa {
    padding: 9px 10px;
  }
  textarea {
    font: inherit;
    font-size: 14px;
    color: var(--sh-text);
    background: var(--sh-field);
    border: 1px solid var(--sh-field-line);
    padding: 9px 10px;
    resize: vertical;
  }
  .add-note {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 0;
    color: var(--sh-heading);
  }
  .add-note svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 2;
    stroke-linecap: round;
  }
  .out {
    order: 10;
    display: flex;
    gap: 10px;
    align-items: flex-start;
    margin: 0;
  }
  /* Empty, it stays in the accessibility tree but takes no space. */
  .out:empty {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
  }
  .out p,
  .hint {
    margin: 0;
  }
  .msg {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 6px 12px;
    min-width: 0;
  }
  .out.notice {
    order: 0;
    padding: 12px;
    border-radius: 8px;
    background: var(--sh-alert-bg);
  }
  .out.notice .msg {
    flex-direction: column;
    align-items: flex-start;
  }
  .out.notice p {
    font-size: 14px;
    line-height: 1.4;
    color: var(--sh-text);
  }
  .amber {
    margin-top: 6px;
    background: var(--sh-alert);
  }
  .hint {
    font-size: 13px;
    line-height: 1.45;
    color: var(--sh-muted);
    margin-top: -4px;
  }
  button.inline {
    padding: 0;
    text-decoration: underline;
    text-underline-offset: 3px;
    color: var(--sh-heading);
  }
  .out :global(button.inline:hover:not(:disabled)) {
    text-decoration-thickness: 2px;
  }
</style>
