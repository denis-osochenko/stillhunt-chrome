<!-- The status mode of a new tracker, for either storage. -->
<script lang="ts">
  import { STATUS_EXAMPLES } from "./status-examples";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const MODES = [
    { value: "history", name: "Status history (several labels)" },
    { value: "single", name: "One status per job" },
  ] as const;
</script>

<fieldset>
  <legend>Status mode</legend>
  {#each MODES as m (m.value)}
    <label>
      <input
        type="radio"
        name="status-mode"
        value={m.value}
        bind:group={ctl.form.statusMode}
      />
      <span class="option">
        <span>{m.name}</span><span class="muted">
          {STATUS_EXAMPLES[m.value]}
        </span>
      </span>
    </label>
  {/each}
</fieldset>

<style>
  fieldset {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-3);
  }
</style>
