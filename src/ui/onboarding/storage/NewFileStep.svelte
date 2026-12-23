<!-- Excel PRD §4.3: status mode and name; the save dialog gives the place. -->
<script lang="ts">
  import { MAX_NAME_LENGTH } from "@/config";
  import { STATUS_EXAMPLES } from "../status-examples";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<form
  onsubmit={(e) => {
    e.preventDefault();
    // The save dialog opens only from the click itself.
    if (ctl.nameOk) void ctl.createFile();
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
  <div class="name">
    <label for="tracker-name">File name</label>
    <input
      id="tracker-name"
      type="text"
      maxlength={MAX_NAME_LENGTH}
      bind:value={ctl.form.name}
    />
    <span aria-hidden="true">.xlsx</span>
  </div>
  <div class="sh-notice tip">
    <strong>Tip: save it in a synced folder</strong>
    <span>
      Keeping it backed up and in sync is up to you. The easy way: save it in a
      folder your cloud storage already syncs, such as Google Drive, OneDrive,
      Dropbox or iCloud Drive.
    </span>
  </div>
  <div class="actions">
    <button type="submit" class="primary" disabled={ctl.picking || !ctl.nameOk}>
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

  .name {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
  }

  .name input {
    flex: 1;
    min-width: 0;
  }

  .tip {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-1);
  }

  form .actions {
    margin-top: 0;
  }
</style>
