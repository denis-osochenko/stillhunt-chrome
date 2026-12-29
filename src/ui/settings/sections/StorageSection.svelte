<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import { trackingSummary } from "./tracker-stats";
  import Notice from "@/ui/kit/Notice.svelte";
  import Section from "@/ui/kit/Section.svelte";
  import { sheetUrl as sheetLink } from "@/ui/shared/sheet-url";
  import { canWrite } from "@/ui/shared/can-write";
  import { describeError } from "@/ui/shared/error-text";
  import { fileStateOf } from "@/ui/shared/file-state";
  import FileNotes from "@/ui/kit/FileNotes.svelte";
  import FileNotice from "@/ui/app/FileNotice.svelte";
  import { getServices } from "@/ui/shared/services";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";

  type Props = {
    snapshot: TrackerSnapshot;
    /** Re-enters onboarding at sign-in. */
    onSwitch: () => void;
    /** True while Refresh, Reconnect, Discard or Sign in runs; lets the page hold back Sign out. */
    working?: boolean;
    /** Leaves Settings for the board; drawn as the X at the section's top-right. */
    onClose?: () => void;
  };
  let {
    snapshot,
    onSwitch,
    working = $bindable(false),
    onClose,
  }: Props = $props();
  const { rpc, auth } = getServices();

  const authExpired = $derived(
    snapshot.error?.code === "AuthExpired" &&
      snapshot.backend === "google-sheets",
  );

  /** Null for a Google Sheets tracker. */
  const file = $derived(fileStateOf(snapshot));
  const sheetUrl = $derived(sheetLink(snapshot));
  const waiting = $derived(snapshot.waitingWrites ?? 0);

  let busy = $state(false);
  let refreshing = $state(false);
  let reconnecting = $state(false);
  let stillReadOnly = $state(false);
  $effect(() => {
    working = busy || refreshing || reconnecting;
  });
  // add-page HLD §8: one gate for the alert and the Reconnect button.
  // A file that cannot be used has its own notice instead.
  const viewOnly = $derived(
    snapshot.backend !== null && file === null && !canWrite(snapshot),
  );
  // A note about the last Reconnect belongs to that tracker only.
  $effect(() => {
    void snapshot.source?.id;
    stillReadOnly = false;
  });
  let confirmingDiscard = $state(false);
  // Errors of the buttons below; the snapshot's own error is shown when this is empty.
  let problem = $state("");
  // Nothing waiting to discard: the confirm goes away (a first-try write is not offered for discard).
  $effect(() => {
    if (snapshot.pendingWrites === 0 || waiting === 0)
      confirmingDiscard = false;
  });
  const alertText = $derived(
    problem ||
      (authExpired
        ? ""
        : snapshot.error && file === null
          ? describeError(snapshot.error).message
          : ""),
  );
  const statusText = $derived(
    authExpired
      ? "Signed out of Google. Sign in to sync with your tracker."
      : "",
  );

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    problem = "";
    try {
      await rpc("tracker.refresh", undefined);
    } catch (e) {
      problem = describeError(e).message;
    } finally {
      refreshing = false;
    }
  }

  /** Sign in again; getToken(true) must be the click's first call to keep its user activation. */
  async function signIn() {
    if (busy) return;
    busy = true;
    problem = "";
    try {
      await auth.getToken(true);
      await rpc("auth.changed", { signedIn: true });
    } catch (e) {
      if ((e as { code?: string } | null)?.code !== "SignInCancelled")
        problem = describeError(e).message;
    } finally {
      busy = false;
    }
  }

  /** add-page HLD §8: re-checks access; the snapshot arrives by push, the result tells if it is still view-only. */
  async function reconnect() {
    if (reconnecting) return;
    reconnecting = true;
    stillReadOnly = false;
    problem = "";
    try {
      stillReadOnly = !canWrite(await rpc("tracker.reconnect", undefined));
    } catch (e) {
      problem = describeError(e).message;
    } finally {
      reconnecting = false;
    }
  }

  async function discard() {
    busy = true;
    problem = "";
    try {
      await rpc("tracker.discardPending", undefined);
      confirmingDiscard = false;
    } catch (e) {
      problem = describeError(e).message;
    } finally {
      busy = false;
    }
  }

  const summary = $derived(trackingSummary(snapshot.rows));
</script>

<Section
  title="Tracker"
  description={file
    ? "The Excel file your jobs are kept in."
    : "The Google Sheet your jobs are kept in."}
  id="section-storage"
>
  {#snippet aside()}
    {#if onClose}
      <button
        class="close"
        aria-label="Close settings"
        title="Close settings"
        onclick={onClose}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    {/if}
  {/snippet}
  <div class="stack">
    {#if file?.kind === "access" || file?.kind === "problem"}
      <FileNotice
        {file}
        fileId={snapshot.source?.id ?? ""}
        refresh={() => rpc("tracker.refresh", undefined)}
        onsetup={onSwitch}
      />
    {/if}
    {#if viewOnly}
      <Notice title="Can't edit this tracker" role="alert">
        <p>
          “{snapshot.source?.name ?? ""}” is view-only. {PRODUCT_NAME} can't add jobs,
          change settings, colour or sort it. Ask the owner for edit access, then
          <strong>Reconnect</strong>, or <strong>Switch</strong> to another
          tracker.
          {#if stillReadOnly}Still view-only.{/if}
        </p>
      </Notice>
    {/if}
    <div class="source">
      <svg class="sheet-icon" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="2.5" width="18" height="19" rx="2.5" />
        <path d="M7 8h10M7 12h10M7 16h10M11.5 8v9" />
      </svg>
      <div class="names">
        {#if file}
          <span class="file">
            <strong class="filename" title={file.name}>{file.name}</strong>
            <span>· Excel file</span>
          </span>
          <span class="muted">
            On your computer, in the folder where you saved it.
          </span>
        {:else if snapshot.source}
          {#if sheetUrl}<a href={sheetUrl} target="_blank" rel="noreferrer">
              <strong>{snapshot.source.name}</strong>
            </a>{:else}<strong>{snapshot.source.name}</strong>{/if}
        {/if}
        {#if snapshot.source && summary}
          <span class="muted">{summary}</span>
        {/if}
      </div>
    </div>
    {#if file}
      <p>
        Backup and sync are up to you. Keep the file in a folder your cloud
        storage syncs.
      </p>
      <div class="muted"><FileNotes /></div>
    {/if}
    {#if waiting > 0}
      <p class="muted">
        {waiting}
        {waiting === 1 ? "change" : "changes"} waiting to be saved.
        {#if !confirmingDiscard}
          <button
            class="quiet"
            disabled={busy}
            onclick={() => (confirmingDiscard = true)}
          >
            Discard
          </button>
        {/if}
      </p>
    {/if}
    {#if confirmingDiscard}
      <p>Discard them? They are lost for good.</p>
      <div class="actions">
        <button class="primary" disabled={busy} onclick={discard}>
          Discard changes
        </button>
        <button disabled={busy} onclick={() => (confirmingDiscard = false)}>
          Cancel
        </button>
      </div>
    {/if}
    {#if (snapshot.droppedWrites ?? 0) > 0}
      <p class="muted">
        {snapshot.droppedWrites}
        {snapshot.droppedWrites === 1 ? "change" : "changes"} could not be saved after
        repeated tries and {snapshot.droppedWrites === 1 ? "was" : "were"} dropped.
      </p>
    {/if}
    <p role="status">{statusText}</p>
    <p role="alert">{alertText}</p>

    <div class="actions">
      {#if authExpired}
        <button class="primary" disabled={busy} onclick={signIn}>
          Sign in
        </button>
      {:else}
        <button disabled={refreshing} onclick={refresh}>Refresh</button>
        {#if viewOnly}
          <button disabled={reconnecting || busy} onclick={reconnect}>
            Reconnect
          </button>
        {/if}
        <button disabled={busy || reconnecting} onclick={onSwitch}>
          Switch tracker
        </button>
      {/if}
    </div>
  </div>
</Section>

<style>
  /* A round X: big enough to find at a glance, quiet until hovered. */
  button.close {
    display: grid;
    place-items: center;
    box-sizing: border-box;
    width: var(--sh-control);
    height: var(--sh-control);
    padding: 0;
    border-radius: var(--sh-radius-pill);
    color: var(--sh-heading);
  }
  .close svg {
    width: 20px; /* style-ok: icon glyph size */
    height: 20px; /* style-ok: icon glyph size */
    fill: none;
    stroke: currentcolor;
    stroke-width: 2.2;
    stroke-linecap: round;
  }
  /* Space sits above each filled child, so the empty live regions leave no gap. */
  .stack > :global(:not(:first-child, :empty)) {
    margin-top: var(--sh-space-4);
  }
  .stack :global(p) {
    margin-bottom: 0;
  }
  .source {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
  }
  .sheet-icon {
    flex: none;
    width: 28px;
    height: 28px;
    fill: none;
    stroke: var(--sh-moss);
    stroke-width: 1.4;
  }
  .sheet-icon rect {
    fill: var(--sh-hover);
  }
  .file {
    display: flex;
    gap: var(--sh-space-1);
    min-width: 0;
  }
  .filename {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .names {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-1);
    font-size: var(--sh-text-md);
  }
</style>
