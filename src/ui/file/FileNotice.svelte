<!-- What is wrong with the tracker's file and the one button that helps (excel PRD §7). -->
<script lang="ts">
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import type { FileAccess } from "./access.svelte";
  import { fileNotice } from "./problem-text";

  type Props = {
    snapshot: TrackerSnapshot;
    access: FileAccess;
    /** Access is back. */
    onAllowed: () => void;
    onSetUpAgain: () => void;
  };
  let { snapshot, access, onAllowed, onSetUpAgain }: Props = $props();
  const notice = $derived(fileNotice(snapshot, access.asking));

  async function act() {
    if (notice?.kind === "fileProblem") return onSetUpAgain();
    const id = snapshot.source?.id;
    if (id !== undefined && (await access.ask(id))) onAllowed();
  }
</script>

{#if notice}
  <div class="sh-notice" role="alert">
    <p>{notice.text}</p>
    <button type="button" onclick={act}>{notice.action}</button>
  </div>
{/if}

<style>
  .sh-notice {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-2) var(--sh-space-3);
  }
  p {
    margin: 0;
  }
</style>
