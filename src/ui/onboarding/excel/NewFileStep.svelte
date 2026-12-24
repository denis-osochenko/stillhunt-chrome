<!-- excel PRD §4.3: the new tracker's mode and file name; the save dialog creates it. -->
<script lang="ts">
  import { MAX_NAME_LENGTH } from "@/config";
  import { focusOnMount } from "../focus";
  import StatusModeField from "../steps/StatusModeField.svelte";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<form
  onsubmit={(e) => {
    e.preventDefault();
    void ctl.chooseWhere();
  }}
>
  <StatusModeField bind:value={ctl.form.statusMode} />
  <div class="name">
    <label for="tracker-name">File name</label>
    <input
      id="tracker-name"
      type="text"
      maxlength={MAX_NAME_LENGTH}
      bind:value={ctl.form.name}
    />
    <span class="muted">.xlsx</span>
  </div>
  <div class="tip">
    <p class="title">Tip: save it in a synced folder</p>
    <p>
      Keeping it backed up and in sync is up to you. The easy way: save it in a
      folder your cloud storage already syncs, such as Google Drive, OneDrive,
      Dropbox or iCloud Drive.
    </p>
  </div>
  <div class="actions">
    <button type="submit" class="primary" disabled={ctl.picking}>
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
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
    padding: var(--sh-space-4);
    border: 1px solid var(--sh-line);
    border-radius: var(--sh-radius-lg);
    background: var(--sh-surface);
    font-size: var(--sh-text-sm);
  }

  .tip p {
    margin: 0;
  }

  .tip .title {
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-heading);
  }

  form .actions {
    margin-top: 0;
  }
</style>
