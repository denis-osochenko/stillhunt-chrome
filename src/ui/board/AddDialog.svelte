<!-- board HLD §8.5, PRD §7.4: the popup's form in a modal dialog, with its own draft. -->
<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import { PRODUCT_NAME } from "@/config";
  import type { WriteOutcome } from "@/service/contract/outcomes";
  import type { NewRow } from "@/tracker/rows";
  import { rowKey } from "@/tracker/keys";
  import { accessGate } from "@/ui/job-form/file-access";
  import { createJobForm } from "@/ui/job-form/controller.svelte";
  import JobForm from "@/ui/job-form/JobForm.svelte";
  import { BOARD_FILE_DUPLICATE_HINT } from "@/ui/job-form/types";
  import { getServices } from "@/ui/shared/services";
  import { sheetUrl } from "@/ui/shared/sheet-url";
  import { isFileTracker } from "@/ui/shared/file-problem";
  import { boardDraft } from "./board-draft";
  import type { BoardController } from "./state/controller.svelte";
  import { cardEl } from "./shared/card-el";
  import { claimEscape } from "./shared/escape";

  interface Props {
    ctl: BoardController;
    open: boolean;
    onclose(): void;
  }
  let { ctl, open, onclose }: Props = $props();

  const { rpc, files } = getServices();
  let sent: NewRow | null = null;
  const form = createJobForm({
    rpc,
    // The duplicate check sees the waiting writes too (board HLD §8.1).
    snapshot: () =>
      ctl.snapshot === null ? null : { ...ctl.snapshot, rows: ctl.rows },
    draft: boardDraft,
    // The board has no current tab; an empty status means the Default status setting.
    prefill: { link: "", status: "" },
    onSubmitted: (row) => (sent = row),
    // The notice with Allow is behind the dialog.
    access: accessGate(
      files,
      () => ctl.snapshot,
      () => ctl.refresh(),
    ),
  });

  let dialog = $state<HTMLDialogElement>();
  let ready = $state(false);
  let opener: HTMLElement | null = null;
  let shown = false;

  async function show(el: HTMLDialogElement) {
    shown = true;
    opener = document.activeElement as HTMLElement | null;
    if (!el.open) el.showModal();
    await form.init();
    // Closed again while the draft was being read.
    if (shown) ready = true;
  }
  function hide(el: HTMLDialogElement) {
    shown = false;
    ready = false;
    form.flush();
    if (el.open) el.close();
    opener?.focus();
    opener = null;
  }
  $effect(() => {
    if (!dialog) return;
    if (open && !shown) void show(dialog);
    else if (!open && shown) hide(dialog);
  });
  onDestroy(() => form.flush());

  async function done(outcome: WriteOutcome, ref: { key: string } | null) {
    // A queued add has no row reference yet: its card is keyed by its Company and Title.
    const key = ref?.key ?? (sent ? rowKey(sent.company, sent.title) : null);
    onclose();
    if (key === null) return;
    await ctl.added(outcome, { key });
    await tick();
    // No card when its column is collapsed or a filter hides it: nothing to scroll to.
    cardEl(key)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }
  function openSheet() {
    const s = ctl.snapshot;
    const url = s === null ? null : sheetUrl(s);
    if (url !== null) window.open(url, "_blank", "noreferrer");
  }
</script>

<dialog
  bind:this={dialog}
  class="add-dialog"
  aria-labelledby="add-dialog-title"
  onkeydown={(e) => {
    // A claimed Esc keydown makes Chrome skip the dialog's own `cancel`, so close here.
    if (e.key !== "Escape") return;
    claimEscape(e);
    onclose();
  }}
  oncancel={(e) => {
    e.preventDefault();
    onclose();
  }}
>
  {#if open}
    <div class="top">
      <span
        id="add-dialog-title"
        class:cut={isFileTracker(ctl.snapshot)}
        title={isFileTracker(ctl.snapshot)
          ? ctl.snapshot?.source?.name
          : undefined}
      >
        Add a job to {ctl.snapshot?.source?.name ?? PRODUCT_NAME}
      </span>
      <button
        type="button"
        class="close"
        aria-label="Close"
        onclick={() => onclose()}
      >
        ✕
      </button>
    </div>
    {#if ready}
      <JobForm
        ctl={form}
        onDone={(o, r) => void done(o, r)}
        onOpenSheet={openSheet}
        fileHint={BOARD_FILE_DUPLICATE_HINT}
      />
    {/if}
  {/if}
</dialog>

<style>
  .add-dialog {
    width: 420px;
    max-width: calc(100vw - 2 * var(--sh-space-4));
    max-height: calc(100vh - 2 * var(--sh-space-4));
    padding: 0;
    border: 0;
    border-radius: var(--sh-radius-lg);
    overflow: hidden;
    background: var(--sh-surface);
    color: inherit;
    box-shadow: var(--sh-shadow-pop);
  }
  .add-dialog[open] {
    display: flex;
    flex-direction: column;
  }
  .add-dialog::backdrop {
    background: color-mix(in srgb, var(--sh-ink) 45%, transparent);
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sh-space-2);
    padding: var(--sh-space-3) var(--sh-space-4) var(--sh-space-2);
    background: var(--sh-bar);
    color: var(--sh-bar-muted);
    font-size: var(--sh-text-sm);
  }
  .cut {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .close {
    min-height: 0;
    padding: var(--sh-space-1) var(--sh-space-2);
    border-color: transparent;
    background: transparent;
    color: var(--sh-bar-text);
  }
  .close:hover:not(:disabled) {
    background: var(--sh-hover);
    border-color: var(--sh-heading);
  }
  /* The footer's styles belong to the popup page; the dialog styles its own. */
  .add-dialog :global(.pp-footer) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--sh-space-3) var(--sh-space-4);
    border-top: 1px solid var(--sh-line);
    background: var(--sh-surface);
  }
  .add-dialog :global(.pp-footer button) {
    padding: 0 var(--sh-space-5);
    font-size: var(--sh-text-md);
  }
</style>
