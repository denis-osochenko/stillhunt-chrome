<!-- The one notice of a tracker file that cannot be used, on the Board and in Settings (Excel storage PRD §7.1, §7.2). -->
<script lang="ts">
  import { onDestroy } from "svelte";
  import { describeError } from "@/ui/shared/error-text";
  import type { FileState } from "@/ui/shared/file-state";
  import { getServices } from "@/ui/shared/services";

  type Props = {
    file: FileState;
    /** The id the file's handle is stored under. */
    fileId: string;
    /** Reads the file again once access is back. */
    refresh: () => Promise<unknown>;
    /** Opens set-up at the storage choice. */
    onsetup: () => void;
    /** A flat line under the board header instead of a box. */
    line?: boolean;
  };
  let { file, fileId, refresh, onsetup, line = false }: Props = $props();
  const { files } = getServices();

  const ASKING_MS = 300;
  let busy = false;
  /** Chrome's question is still open: say which answer ends the asking. */
  let asking = $state(false);
  let problem = $state("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(timer));

  /** `files.allow` is called inside the click: Chrome asks only then. */
  async function allow() {
    if (busy) return;
    busy = true;
    problem = "";
    timer = setTimeout(() => (asking = true), ASKING_MS);
    try {
      const answer = files.allow(fileId);
      const granted = await answer.finally(() => {
        clearTimeout(timer);
        asking = false;
      });
      if (granted) await refresh();
    } catch (e) {
      problem = describeError(e).message;
    } finally {
      busy = false;
    }
  }

  function setUp(e: MouseEvent) {
    e.preventDefault();
    onsetup();
  }
</script>

<div
  class="sh-notice file-notice"
  class:line
  role={file.kind === "access" ? "status" : "alert"}
>
  {#if file.kind === "access"}
    <span>
      Allow access to “{file.name}” to see the latest copy and make changes.
      {#if asking}
        If Chrome offers “Allow on every visit”, choose it and Chrome won't ask
        again.
      {/if}
    </span>
    <button onclick={() => void allow()}>Allow</button>
  {:else}
    <span>
      Can't use “{file.name}”: {file.reason}.{file.at
        ? ` Showing the copy from ${file.at}.`
        : ""}
    </span>
    <a href="?onboarding=1" onclick={setUp}>Set up again</a>
  {/if}
</div>
{#if problem}<p class="problem" role="alert">{problem}</p>{/if}

<style>
  .file-notice {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
    font-size: var(--sh-text-sm);
  }
  .line {
    flex: none;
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
  .problem {
    margin: 0;
    padding: var(--sh-space-1) var(--sh-space-4);
    font-size: var(--sh-text-sm);
  }
</style>
