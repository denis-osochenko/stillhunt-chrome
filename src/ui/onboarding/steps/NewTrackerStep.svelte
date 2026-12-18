<script lang="ts">
  import { MAX_NAME_LENGTH } from "../../../config";
  import { STATUS_EXAMPLES } from "../../status-examples";
  import { focusOnMount } from "../focus";
  import AccountButton from "./AccountButton.svelte";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<form
  onsubmit={(e) => {
    e.preventDefault();
    if (ctl.nameOk && !ctl.pickingFolder) void ctl.create();
  }}
>
  <fieldset>
    <legend>Status mode</legend>
    <label>
      <input
        type="radio"
        name="status-mode"
        value="history"
        bind:group={ctl.form.statusMode}
      />
      <span class="option">
        <span>Status history (several labels)</span><span class="muted">
          {STATUS_EXAMPLES.history}
        </span>
      </span>
    </label>
    <label>
      <input
        type="radio"
        name="status-mode"
        value="single"
        bind:group={ctl.form.statusMode}
      />
      <span class="option">
        <span>One status per job</span><span class="muted">
          {STATUS_EXAMPLES.single}
        </span>
      </span>
    </label>
  </fieldset>
  <div class="form-grid" role="group" aria-labelledby="tracker-file">
    <span id="tracker-file" class="caption">Tracker file</span>
    <label class="form-label" for="tracker-name">Name</label>
    <input
      id="tracker-name"
      type="text"
      maxlength={MAX_NAME_LENGTH}
      bind:value={ctl.form.name}
    />
    <span class="form-label">Location</span>
    <span>
      {ctl.form.folder ? `Folder “${ctl.form.folder.name}”` : "My Drive (root)"}
    </span>
    <button
      type="button"
      disabled={ctl.pickingFolder}
      onclick={ctl.changeFolder}
    >
      Change
    </button>
  </div>
  <div class="actions">
    <button
      type="submit"
      class="primary"
      disabled={ctl.pickingFolder || !ctl.nameOk}
    >
      Create tracker
    </button>
    <button type="button" onclick={ctl.back}>Back</button>
    <AccountButton {ctl} disabled={ctl.pickingFolder} />
  </div>
</form>

<style>
  /* Layout only; field looks come from base.css. */
  form {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-5);
  }

  fieldset {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-3);
  }

  .form-grid {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: var(--sh-space-2) var(--sh-space-3);
  }

  .form-grid .caption,
  .form-grid .form-label {
    color: var(--sh-muted);
    font-size: var(--sh-text-sm);
  }

  .form-grid .caption {
    grid-column: 1 / -1;
  }

  /* A field with no action button fills the value and action columns. */
  .form-grid input {
    grid-column: 2 / -1;
    min-width: 0;
  }

  form .actions {
    margin-top: 0;
  }
</style>
