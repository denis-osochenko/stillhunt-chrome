<!-- The status mode choice of a new tracker, in either storage. -->
<script lang="ts">
  import type { StatusMode } from "@/tracker/types";
  import { STATUS_EXAMPLES } from "./status-examples";

  let { form }: { form: { statusMode: StatusMode } } = $props();
</script>

<fieldset>
  <legend>Status mode</legend>
  <label>
    <input
      type="radio"
      name="status-mode"
      value="history"
      bind:group={form.statusMode}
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
      bind:group={form.statusMode}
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
