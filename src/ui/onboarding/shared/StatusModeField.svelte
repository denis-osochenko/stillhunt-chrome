<!-- How statuses work in a new tracker; the same choice for both storage types. -->
<script lang="ts">
  import { STATUS_EXAMPLES } from "../status-examples";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
</script>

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

<style>
  fieldset {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-3);
  }
</style>
