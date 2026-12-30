<!-- excel-storage PRD §4.3: name and place of a new Excel tracker. -->
<script lang="ts">
  import { MAX_NAME_LENGTH } from "@/config";
  import { focusOnMount } from "../focus";
  import StatusModeField from "../shared/StatusModeField.svelte";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<form
  onsubmit={(e) => {
    e.preventDefault();
    if (ctl.nameOk) void ctl.create();
  }}
>
  <StatusModeField {ctl} />
  <div class="name">
    <label for="file-name">File name</label>
    <input
      id="file-name"
      type="text"
      maxlength={MAX_NAME_LENGTH - ".xlsx".length}
      bind:value={ctl.form.name}
    />
    <span class="muted">.xlsx</span>
  </div>
  <div class="tip">
    <p><strong>Tip: save it in a synced folder</strong></p>
    <p class="muted">
      Keeping it backed up and in sync is up to you. The easy way: save it in a
      folder your cloud storage already syncs, such as Google Drive, OneDrive,
      Dropbox or iCloud Drive.
    </p>
  </div>
  {#if ctl.unknownFile !== ""}
    <p>
      This changes the tracker on every computer that uses this Chrome profile.
    </p>
  {/if}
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

  .name label {
    color: var(--sh-muted);
    font-size: var(--sh-text-sm);
  }

  .name input {
    flex: 1;
    min-width: 0;
  }

  .tip {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-1);
    padding: var(--sh-space-4);
    border: 1px solid var(--sh-line);
    border-radius: var(--sh-radius-lg);
  }

  form .actions {
    margin-top: 0;
  }
</style>
