<!-- Name and status mode of a new Excel tracker; the save dialog gives the place (Excel storage PRD §4.3). -->
<script lang="ts">
  import { MAX_NAME_LENGTH } from "@/config";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";
  import StatusModeField from "./StatusModeField.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<form
  onsubmit={(e) => {
    e.preventDefault();
    // Called straight away: the save dialog needs the click.
    void ctl.chooseWhereToSave();
  }}
>
  <StatusModeField form={ctl.form} />
  <div class="name">
    <label for="file-name">File name</label>
    <input
      id="file-name"
      type="text"
      maxlength={MAX_NAME_LENGTH}
      bind:value={ctl.form.name}
    />
    <span aria-hidden="true">.xlsx</span>
  </div>
  <div class="tip">
    <p><strong>Tip: save it in a synced folder</strong></p>
    <p>
      Keeping it backed up and in sync is up to you. The easy way: save it in a
      folder your cloud storage already syncs, such as Google Drive, OneDrive,
      Dropbox or iCloud Drive.
    </p>
  </div>
  <div class="actions">
    <button type="submit" class="primary" disabled={ctl.picking || !ctl.nameOk}>
      Choose where to save
    </button>
    <button type="button" disabled={ctl.picking} onclick={ctl.back}>
      Back
    </button>
  </div>
  <p class="muted">
    Already have a tracker file? Go <strong>Back</strong> and open it; saving over
    it erases it.
  </p>
</form>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-5);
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
    padding: var(--sh-space-4);
    border: 1px solid var(--sh-line);
    border-radius: var(--sh-radius-lg);
    background: var(--sh-surface);
  }

  .tip p {
    margin: 0;
  }

  form .actions {
    margin-top: 0;
  }
</style>
