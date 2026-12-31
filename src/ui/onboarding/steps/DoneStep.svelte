<script lang="ts">
  import Notice from "@/ui/kit/Notice.svelte";
  import { setupPartsOf } from "@/ui/storage/setup";
  import { wordsFor } from "@/ui/storage/words";
  import { focusOnMount } from "@/ui/storage/focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const folder = $derived(ctl.form.folder);
  const backend = $derived(ctl.result?.snapshot.backend);
  const parts = $derived(setupPartsOf(backend));
</script>

<h2 tabindex="-1" {@attach focusOnMount}>{ctl.heading}</h2>
{#if ctl.loadProblem}
  <Notice title={ctl.loadProblem} role="alert">
    <p>
      The tracker is set up. Fix the problem above, then use Refresh on the
      settings page.
    </p>
  </Notice>
{/if}
<p>Tracker: <strong>{ctl.result?.snapshot.source?.name ?? ""}</strong></p>
{#if ctl.result?.folderMoveFailed && folder}
  <p class="muted">{parts.notMoved(folder.name)}</p>
{/if}
{#if ctl.sites.names.length > 0}
  <p>Showing your tracker on {ctl.sites.names.join(" and ")}.</p>
{/if}
{#if parts.doneNotes}
  <parts.doneNotes />
{/if}
{#if ctl.sheetUrl}
  <p>
    <a href={ctl.sheetUrl} target="_blank" rel="noreferrer">
      {wordsFor(backend).openTracker}
    </a>
  </p>
{/if}
{#if ctl.canFinish}
  <div class="actions">
    <button class="primary" onclick={ctl.finish}>Open board</button>
  </div>
{/if}
