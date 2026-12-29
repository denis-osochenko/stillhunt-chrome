<script lang="ts">
  import FileNotes from "@/ui/kit/FileNotes.svelte";
  import Notice from "@/ui/kit/Notice.svelte";
  import { isFile } from "@/ui/shared/file-state";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const folder = $derived(ctl.form.folder);
</script>

<h2 tabindex="-1" use:focusOnMount>{ctl.heading}</h2>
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
  <p class="muted">Couldn't move it to {folder.name}; it's in My Drive.</p>
{/if}
{#if ctl.sites.names.length > 0}
  <p>Showing your tracker on {ctl.sites.names.join(" and ")}.</p>
{/if}
{#if ctl.sheetUrl}
  <p>
    <a href={ctl.sheetUrl} target="_blank" rel="noreferrer"> Open sheet </a>
  </p>
{/if}
{#if isFile(ctl.result?.snapshot ?? null)}
  <div>
    <p><strong>Good to know</strong></p>
    <FileNotes />
  </div>
{/if}
{#if ctl.canFinish}
  <div class="actions">
    <button class="primary" onclick={ctl.finish}>Open board</button>
  </div>
{/if}
