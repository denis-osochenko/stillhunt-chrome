<!-- Excel PRD §4.3: status mode and name of a new Excel tracker; the system dialog picks the place. -->
<script lang="ts">
  import { MAX_NAME_LENGTH } from "@/config";
  import { focusOnMount } from "../shared/focus";
  import type { Onboarding } from "../controller.svelte";
  import StatusModeField from "../shared/StatusModeField.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<form
  onsubmit={(e) => {
    e.preventDefault();
    if (ctl.nameOk) void ctl.saveNewFile();
  }}
>
  <StatusModeField {ctl} />
  <div class="name">
    <label for="file-name">File name</label>
    <input
      id="file-name"
      type="text"
      maxlength={MAX_NAME_LENGTH}
      bind:value={ctl.form.name}
    />
    <span class="muted">.xlsx</span>
  </div>
  <div class="tip">
    <p class="tip-title">Tip: save it in a synced folder</p>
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
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: var(--sh-space-2) var(--sh-space-3);
  }

  .name input {
    min-width: 0;
  }

  .tip {
    padding: var(--sh-space-3) var(--sh-space-4);
    border: 1px solid var(--sh-line);
    border-radius: var(--sh-radius-lg);
    font-size: var(--sh-text-sm);
  }

  .tip-title {
    font-weight: var(--sh-weight-semibold);
  }
</style>
