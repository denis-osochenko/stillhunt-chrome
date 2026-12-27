<!-- Excel storage PRD §4.3. -->
<script lang="ts">
  import { MAX_NAME_LENGTH } from "@/config";
  import Notice from "@/ui/kit/Notice.svelte";
  import { focusOnMount } from "../focus";
  import StatusModeField from "./StatusModeField.svelte";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const nameOk = $derived(ctl.form.fileName.trim() !== "");
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<!-- The submit handler opens the save dialog at once: the dialog needs the click. -->
<form
  onsubmit={(e) => {
    e.preventDefault();
    void ctl.excel.createNew();
  }}
>
  <StatusModeField {ctl} />
  <div class="file">
    <label class="form-label" for="file-name">File name</label>
    <input
      id="file-name"
      type="text"
      maxlength={MAX_NAME_LENGTH - ".xlsx".length}
      bind:value={ctl.form.fileName}
    />
    <span class="muted">.xlsx</span>
  </div>
  <Notice title="Tip: save it in a synced folder">
    <p>
      Keeping it backed up and in sync is up to you. The easy way: save it in a
      folder your cloud storage already syncs, such as Google Drive, OneDrive,
      Dropbox or iCloud Drive.
    </p>
  </Notice>
  <div class="actions">
    <button type="submit" class="primary" disabled={ctl.picking || !nameOk}>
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

  .file {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
  }

  .file input {
    flex: 1;
    min-width: 0;
  }

  form .actions {
    margin-top: 0;
  }
</style>
