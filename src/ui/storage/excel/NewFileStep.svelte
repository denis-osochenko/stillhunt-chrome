<!-- Status mode and name of a new Excel tracker; the button opens the save dialog (excel PRD §4.3). -->
<script lang="ts">
  import Notice from "@/ui/kit/Notice.svelte";
  import StatusModePicker from "@/ui/kit/StatusModePicker.svelte";
  import { MAX_NAME_LENGTH } from "@/config";
  import { focusOnMount } from "../focus";
  import { STATUS_EXAMPLES } from "../status-examples";
  import type { SetupView } from "../types";
  import type { ExcelFlow } from "./flow.svelte";

  let { ctl, flow }: { ctl: SetupView; flow: ExcelFlow } = $props();
  const ready = $derived(flow.nameOk && !ctl.picking);
</script>

<h2 tabindex="-1" {@attach focusOnMount}>{ctl.heading}</h2>
<form
  onsubmit={(e) => {
    e.preventDefault();
    if (ready) void flow.create();
  }}
>
  <StatusModePicker
    bind:value={ctl.form.statusMode}
    examples={STATUS_EXAMPLES}
  />
  <div class="name">
    <label for="file-name">File name</label>
    <span class="field">
      <input
        id="file-name"
        type="text"
        maxlength={MAX_NAME_LENGTH}
        bind:value={ctl.form.name}
      />
      <span class="muted">.xlsx</span>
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
    <button type="submit" class="primary" disabled={!ready}>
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
    flex-direction: column;
    gap: var(--sh-space-2);
  }
  .field {
    display: flex;
    align-items: center;
    gap: var(--sh-space-2);
  }
  .field input {
    flex: 1;
    min-width: 0;
  }
</style>
