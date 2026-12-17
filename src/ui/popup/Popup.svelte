<!-- add-page HLD §5: the toolbar popup. Rendering only; the rules live in the controller. -->
<script lang="ts">
  import { onMount } from "svelte";
  import { PRODUCT_NAME } from "../../config";
  import { createPopup, type Field } from "./controller.svelte";
  import type { PopupServices } from "./services";

  let { services }: { services: PopupServices } = $props();
  // The services never change during the popup's life.
  // svelte-ignore state_referenced_locally
  const ctl = createPopup(services);
  let company = $state<HTMLInputElement>();

  onMount(() => {
    const onHide = () => ctl.flush();
    window.addEventListener("pagehide", onHide);
    void ctl.init();
    return () => {
      window.removeEventListener("pagehide", onHide);
      ctl.destroy();
    };
  });

  // Company has focus whenever the form (re)appears.
  $effect(() => {
    if (ctl.view === "form") company?.focus();
  });

  const input = (name: Field) => (e: Event) =>
    ctl.setField(name, (e.currentTarget as HTMLInputElement).value);
  const onEnter = (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      void ctl.submit();
    }
  };
</script>

<main>
  <header>
    <h1>{PRODUCT_NAME}</h1>
    <button type="button" class="link" onclick={() => void ctl.openSettings()}
      >Settings</button
    >
  </header>

  {#if ctl.view === "setup"}
    <p>No tracker is set up yet.</p>
    <button type="button" class="primary" onclick={() => void ctl.setUp()}
      >Set up tracker</button
    >
  {:else if ctl.view === "signin"}
    <p>Sign in to Google to add jobs.</p>
    <button type="button" class="primary" onclick={() => void ctl.signIn()}
      >Sign in</button
    >
  {:else if ctl.view === "readonly"}
    <p>This spreadsheet is view-only, so jobs can't be added.</p>
    <button type="button" class="primary" onclick={() => void ctl.openSheet()}
      >Open sheet</button
    >
  {:else if ctl.view === "form"}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        void ctl.submit();
      }}
    >
      <label>
        <span>Company<span aria-hidden="true">*</span></span>
        <input
          bind:this={company}
          value={ctl.form.company}
          oninput={input("company")}
          onkeydown={onEnter}
          required
          aria-required="true"
          maxlength="200"
        />
      </label>
      <label>
        <span>Title</span>
        <input
          value={ctl.form.title}
          oninput={input("title")}
          onkeydown={onEnter}
          maxlength="200"
        />
      </label>
      <label>
        <span>Link</span>
        <input
          value={ctl.form.link}
          oninput={input("link")}
          onkeydown={onEnter}
          maxlength="2000"
        />
      </label>
      <label>
        <span>Status</span>
        <select value={ctl.form.status} onchange={input("status")}>
          <option value=""></option>
          {#each ctl.labels as l (l)}
            <option value={l} selected={l === ctl.form.status}>{l}</option>
          {/each}
        </select>
      </label>
      <label>
        <span>Salary</span>
        <input
          value={ctl.form.salary}
          oninput={input("salary")}
          onkeydown={onEnter}
          maxlength="200"
        />
      </label>
      <label>
        <span>Notes</span>
        <textarea
          rows="3"
          value={ctl.form.notes}
          oninput={input("notes")}
          maxlength="5000"></textarea>
      </label>
      <div class="actions">
        <button type="submit" class="primary" disabled={!ctl.canSubmit}
          >{ctl.status.kind === "adding" ? "Adding…" : "Add to tracker"}</button
        >
        <button
          type="button"
          disabled={ctl.status.kind === "adding"}
          onclick={() => ctl.clear()}>Clear</button
        >
      </div>
    </form>
  {/if}

  <!-- One fixed place for the outcome; it stays in the page when empty so screen readers announce changes. -->
  <div class="line">
    <p role="status">{ctl.status.text}</p>
    {#if ctl.status.kind === "duplicate" || ctl.status.kind === "added"}
      <button type="button" class="link" onclick={() => void ctl.openSheet()}
        >Open sheet</button
      >
    {:else if ctl.status.kind === "failed" && ctl.view === "form"}
      <button type="button" class="link" onclick={() => void ctl.submit()}
        >Try again</button
      >
    {/if}
  </div>
</main>

<style>
  main {
    width: 360px;
    padding: 16px;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 12px;
  }
  header :global(h1) {
    font-size: 1.1rem;
    margin: 0;
  }
  label {
    display: block;
    margin-bottom: 10px;
  }
  label > span {
    display: block;
    font-size: 0.8rem;
    color: var(--sh-muted);
    margin-bottom: 2px;
  }
  input,
  select,
  textarea {
    width: 100%;
  }
  textarea {
    font: inherit;
    font-size: 0.9rem;
    color: var(--sh-text);
    background: var(--sh-field);
    border: 1px solid var(--sh-field-line);
    border-radius: var(--sh-radius);
    padding: 8px 10px;
    resize: vertical;
  }
  .actions {
    margin-top: 4px;
  }
  .line {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-height: 2.4em;
    margin-top: 10px;
  }
  .line p {
    margin: 0;
    flex: 1;
  }
  button.link {
    border: 0;
    background: none;
    padding: 0;
    min-height: 0;
    text-decoration: underline;
    text-underline-offset: 3px;
    white-space: nowrap;
  }
</style>
