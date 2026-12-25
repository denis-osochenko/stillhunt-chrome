<!-- Excel PRD §4.3: status mode and file name; the save dialog chooses the place. -->
<script lang="ts">
  import { MAX_NAME_LENGTH } from "@/config";
  import Notice from "@/ui/kit/Notice.svelte";
  import { focusOnMount } from "../focus";
  import StatusModeFields from "../StatusModeFields.svelte";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<form
  onsubmit={(e) => {
    e.preventDefault();
    void ctl.createFile();
  }}
>
  <StatusModeFields {ctl} />
  <div class="name">
    <label for="file-name">File name</label>
    <input
      id="file-name"
      type="text"
      maxlength={MAX_NAME_LENGTH}
      bind:value={ctl.form.fileName}
    />
    <span>.xlsx</span>
  </div>
  <Notice title="Tip: save it in a synced folder">
    <p>
      Keeping it backed up and in sync is up to you. The easy way: save it in a
      folder your cloud storage already syncs, such as Google Drive, OneDrive,
      Dropbox or iCloud Drive.
    </p>
  </Notice>
  <div class="actions">
    <button
      type="submit"
      class="primary"
      disabled={ctl.picking || !ctl.fileNameOk}
    >
      Choose where to save
    </button>
    <button type="button" disabled={ctl.picking} onclick={ctl.back}>
      Back
    </button>
  </div>
  {#if ctl.elsewhereName}
    <p class="muted">
      This changes the tracker on every computer that uses this Chrome profile.
    </p>
  {/if}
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

  form .actions {
    margin-top: 0;
  }
</style>
