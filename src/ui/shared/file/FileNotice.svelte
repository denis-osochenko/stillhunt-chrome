<!-- Excel storage PRD §7: the board's and Settings' notice for a file that cannot be used now, with its one button. -->
<script lang="ts">
  import type { TrackerFiles } from "@/platform/tracker-file";
  import { ALLOW_TIP, type FileProblem } from "@/ui/shared/file-problem";

  type Props = {
    problem: FileProblem;
    /** The tracker's ID, which Chrome's access is asked for. */
    id: string;
    files: Pick<TrackerFiles, "request">;
    /** Access was given: read the file again. */
    onGranted: () => unknown;
    onSetUpAgain?: (() => void) | undefined;
    /** A full-width line under a header instead of a box. */
    banner?: boolean;
  };
  let {
    problem,
    id,
    files,
    onGranted,
    onSetUpAgain,
    banner = false,
  }: Props = $props();

  let asking = $state(false);
  let refused = $state(false);

  async function allow() {
    if (asking) return;
    // Nothing is awaited before this: Chrome needs the click's activation.
    const answer = files.request(id);
    asking = true;
    const granted = await answer.catch(() => false);
    asking = false;
    refused = !granted;
    if (granted) await onGranted();
  }
</script>

<div class="file-notice sh-notice" class:banner role="status">
  <span>
    {problem.text}
    {#if problem.kind === "access" && (asking || refused)}
      {ALLOW_TIP}
    {/if}
  </span>
  {#if problem.kind === "access"}
    <button type="button" onclick={() => void allow()}>Allow</button>
  {:else}
    <button type="button" onclick={() => onSetUpAgain?.()}>Set up again</button>
  {/if}
</div>

<style>
  .file-notice {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
    flex: none;
    font-size: var(--sh-text-sm);
  }
  .banner {
    border-radius: 0;
    border-width: 0 0 1px;
    padding: var(--sh-space-2) var(--sh-space-4);
  }
  span {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  button {
    min-height: 32px;
  }
</style>
