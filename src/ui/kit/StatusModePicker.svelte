<!-- How statuses are kept: the choice of both "New tracker" steps, with an example under each. -->
<script lang="ts">
  import type { StatusMode } from "@/tracker/types";

  type Props = {
    value: StatusMode;
    /** What the Status cell looks like in each mode. */
    examples: Record<StatusMode, string>;
  };
  let { value = $bindable(), examples }: Props = $props();
  const options: { mode: StatusMode; text: string }[] = [
    { mode: "history", text: "Status history (several labels)" },
    { mode: "single", text: "One status per job" },
  ];
</script>

<fieldset>
  <legend>Status mode</legend>
  {#each options as { mode, text } (mode)}
    <label>
      <input type="radio" name="status-mode" value={mode} bind:group={value} />
      <span class="option">
        <span>{text}</span><span class="muted">{examples[mode]}</span>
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
