<script lang="ts">
  import { MAX_NAME_LENGTH } from "@/config";
  import Notice from "@/ui/kit/Notice.svelte";
  import { STATUS_EXAMPLES } from "../status-examples";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<form
  onsubmit={(e) => {
    e.preventDefault();
    if (ctl.nameOk && !ctl.saving) void ctl.createExcel();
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
  <!-- PRD §4.3: the field holds the name without the extension; the suffix is shown next to it. -->
  <div class="name-row">
    <label for="excel-name">File name</label>
    <div class="name-field">
      <input
        id="excel-name"
        type="text"
        maxlength={MAX_NAME_LENGTH}
        bind:value={ctl.form.name}
      />
      <span class="suffix" aria-hidden="true">.xlsx</span>
    </div>
  </div>
  <Notice title="Tip: save it in a synced folder">
    <p>
      Keeping it backed up and in sync is up to you. The easy way: save it in a
      folder your cloud storage already syncs, such as Google Drive, OneDrive,
      Dropbox or iCloud Drive.
    </p>
  </Notice>
  <div class="actions">
    <button type="submit" class="primary" disabled={ctl.saving || !ctl.nameOk}>
      Choose where to save
    </button>
    <button type="button" onclick={ctl.back}>Back</button>
  </div>
  <p class="muted">
    Already have a tracker file? Go <strong>Back</strong> and open it; saving over
    it erases it.
  </p>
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

  .name-row {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
  }

  .name-row label {
    color: var(--sh-muted);
    font-size: var(--sh-text-sm);
  }

  .name-field {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
  }

  .name-field input {
    flex: 1;
    min-width: 0;
  }

  .suffix {
    color: var(--sh-muted);
    font-size: var(--sh-text-sm);
  }

  form .actions {
    margin-top: 0;
  }
</style>
