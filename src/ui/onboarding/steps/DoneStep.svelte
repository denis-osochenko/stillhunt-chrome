<script lang="ts">
  import { EXCEL_NOTES } from "@/ui/shared/excel-notes";
  import Notice from "@/ui/kit/Notice.svelte";
  import { focusOnMount } from "../focus";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();
  const folder = $derived(ctl.form.folder);
  // PRD §4.5: an Excel tracker gets the file notes instead of a sheet link.
  const excel = $derived(ctl.result?.snapshot.backend === "excel-file");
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
{#if excel}
  <div class="notes">
    <p class="caption">Good to know</p>
    <ul>
      {#each EXCEL_NOTES as note (note)}
        <li>{note}</li>
      {/each}
    </ul>
  </div>
{/if}
{#if ctl.canFinish}
  <div class="actions">
    <button class="primary" onclick={ctl.finish}>Open board</button>
  </div>
{/if}

<style>
  /* PRD §4.5: the file notes on the done step. */
  .notes .caption {
    color: var(--sh-muted);
    font-size: var(--sh-text-sm);
  }

  .notes ul {
    margin: 0;
    padding-left: var(--sh-space-4);
    color: var(--sh-muted);
    font-size: var(--sh-text-sm);
    line-height: var(--sh-leading);
  }
</style>
