<script lang="ts">
  import { MAX_NAME_LENGTH } from "@/config";
  import StatusModePicker from "@/ui/kit/StatusModePicker.svelte";
  import { STATUS_EXAMPLES } from "../status-examples";
  import { focusOnMount } from "../focus";
  import AccountButton from "./AccountButton.svelte";
  import type { SetupView } from "../types";
  import type { GoogleFlow } from "./flow.svelte";

  let { ctl, flow }: { ctl: SetupView; flow: GoogleFlow } = $props();
</script>

<h2 tabindex="-1" {@attach focusOnMount}>{ctl.heading}</h2>
<form
  onsubmit={(e) => {
    e.preventDefault();
    if (ctl.nameOk && !flow.pickingFolder) void flow.create();
  }}
>
  <StatusModePicker
    bind:value={ctl.form.statusMode}
    examples={STATUS_EXAMPLES}
  />
  <div class="form-grid" role="group" aria-labelledby="tracker-file">
    <span id="tracker-file" class="caption">Tracker file</span>
    <label class="form-label" for="tracker-name">Name</label>
    <input
      id="tracker-name"
      type="text"
      maxlength={MAX_NAME_LENGTH}
      bind:value={ctl.form.name}
    />
    <span class="form-label">Location</span>
    <span>
      {ctl.form.folder ? `Folder “${ctl.form.folder.name}”` : "My Drive (root)"}
    </span>
    <button
      type="button"
      disabled={flow.pickingFolder}
      onclick={flow.changeFolder}
    >
      Change
    </button>
  </div>
  <div class="actions">
    <button
      type="submit"
      class="primary"
      disabled={flow.pickingFolder || !ctl.nameOk}
    >
      Create tracker
    </button>
    <button type="button" onclick={ctl.back}>Back</button>
    <AccountButton {flow} disabled={flow.pickingFolder} />
  </div>
</form>

<style>
  /* Layout only; field looks come from base.css. */
  form {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-5);
  }

  .form-grid {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: var(--sh-space-2) var(--sh-space-3);
  }

  .form-grid .caption,
  .form-grid .form-label {
    color: var(--sh-muted);
    font-size: var(--sh-text-sm);
  }

  .form-grid .caption {
    grid-column: 1 / -1;
  }

  /* A field with no action button fills the value and action columns. */
  .form-grid input {
    grid-column: 2 / -1;
    min-width: 0;
  }

  form .actions {
    margin-top: 0;
  }
</style>
