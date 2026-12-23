<script lang="ts">
  import Notice from "@/ui/kit/Notice.svelte";
  import { focusOnMount } from "../focus";
  import { TYPED_NAME_MAX } from "./excel-form";
  import StatusModeFields from "../StatusModeFields.svelte";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
<form
  onsubmit={(e) => {
    e.preventDefault();
    if (ctl.excel.nameOk && !ctl.excel.busy) void ctl.excel.chooseSave();
  }}
>
  <StatusModeFields bind:value={ctl.excel.form.statusMode} />
  <div class="name-row">
    <label for="excel-file-name">File name</label>
    <span class="name">
      <input
        id="excel-file-name"
        type="text"
        maxlength={TYPED_NAME_MAX}
        bind:value={ctl.excel.form.name}
      />
      <span class="ext">.xlsx</span>
    </span>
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
      type="button"
      class="primary"
      disabled={!ctl.excel.nameOk || ctl.excel.busy}
      onclick={ctl.excel.chooseSave}
    >
      Choose where to save
    </button>
    <button type="button" onclick={ctl.back}>Back</button>
  </div>
  <p class="muted">
    Already have a tracker file? Go <strong>Back</strong> and open it; saving over
    it erases it.
  </p>
  {#if ctl.excel.formError}
    <p role="alert">{ctl.excel.formError}</p>
  {/if}
</form>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-5);
  }

  .name-row {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
  }

  .name {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
  }

  .name input {
    flex: 1;
    min-width: 0;
  }

  .ext {
    color: var(--sh-muted);
  }

  form .actions {
    margin-top: 0;
  }
</style>
