<script lang="ts">
  import { PRODUCT_NAME } from "../../config";
  import { trackingSummary } from "./tracker-stats";
  import { canWrite } from "../access";
  import { describeError } from "../errors";
  import { getServices } from "../services";
  import type { TrackerSnapshot } from "../../service/snapshot";

  type Props = {
    snapshot: TrackerSnapshot;
    /** Re-enters onboarding at sign-in. */
    onSwitch: () => void;
    /** The tracker was disconnected; gets the worker's new snapshot. */
    onDisconnected?: (s: TrackerSnapshot) => void;
  };
  let { snapshot, onSwitch, onDisconnected }: Props = $props();
  const { rpc, auth } = getServices();

  const authExpired = $derived(
    snapshot.error?.code === "AuthExpired" &&
      snapshot.backend === "google-sheets",
  );

  const sheetUrl = $derived(
    snapshot.backend === "google-sheets" && snapshot.source && !authExpired
      ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(snapshot.source.id)}/edit`
      : null,
  );

  let busy = $state(false);
  let refreshing = $state(false);
  let reconnecting = $state(false);
  let stillReadOnly = $state(false);
  // add-page HLD §8: one gate for the alert and the Reconnect button.
  const viewOnly = $derived(snapshot.backend !== null && !canWrite(snapshot));
  // A note about the last Reconnect belongs to that tracker only.
  $effect(() => {
    void snapshot.source?.id;
    stillReadOnly = false;
  });
  let confirmingDiscard = $state(false);
  // Errors of the buttons below; the snapshot's own error is shown when this is empty.
  let problem = $state("");
  // Nothing left to discard: the confirm goes away.
  $effect(() => {
    if (snapshot.pendingWrites === 0) confirmingDiscard = false;
  });
  const alertText = $derived(
    problem ||
      (authExpired
        ? ""
        : snapshot.error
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

  /** Signs out of Google (Sheets only), then forgets the tracker; the page re-enters onboarding. */
  async function signOutAndDisconnect() {
    busy = true;
    problem = "";
    let signedOut = false;
    try {
      if (snapshot.backend === "google-sheets") {
        await auth.signOut();
        signedOut = true;
      }
      onDisconnected?.(await rpc("tracker.disconnect", undefined));
    } catch (e) {
      problem = describeError(e).message;
      // Signed out but still connected: let the worker drop its backend.
      if (signedOut) {
        try {
          await rpc("auth.changed", { signedIn: false });
        } catch {
          /* best effort */
        }
      }
    } finally {
      busy = false;
    }
  }
  const summary = $derived(trackingSummary(snapshot.rows));
</script>

<section>
  <h2>Storage</h2>
  {#if viewOnly}
    <p role="alert">
      “{snapshot.source?.name ?? ""}” is view-only. {PRODUCT_NAME} can't add jobs,
      change settings, colour or sort it. Ask the owner for edit access, then
      <strong>Reconnect</strong>, or <strong>Switch</strong> to another tracker.
      {#if stillReadOnly}Still view-only.{/if}
    </p>
  {/if}
  <p>
    <span
      >{snapshot.backend === "google-sheets" ? "Google Sheets" : "None"}</span
    >{#if snapshot.source}: {#if sheetUrl}<a
          href={sheetUrl}
          target="_blank"
          rel="noreferrer"><strong>{snapshot.source.name}</strong></a
        >{:else}<strong>{snapshot.source.name}</strong>{/if}{/if}
  </p>
  {#if snapshot.source && summary}
    <p class="muted">{summary}</p>
  {/if}
  {#if snapshot.pendingWrites > 0}
    <p class="muted">
      {snapshot.pendingWrites}
      {snapshot.pendingWrites === 1 ? "change" : "changes"} waiting to be saved.
      {#if !confirmingDiscard}
        <button disabled={busy} onclick={() => (confirmingDiscard = true)}
          >Discard</button
        >
      {/if}
    </p>
    {#if confirmingDiscard}
      <p>Discard them? They are lost for good.</p>
      <div class="actions">
        <button class="primary" disabled={busy} onclick={discard}
          >Discard changes</button
        >
        <button disabled={busy} onclick={() => (confirmingDiscard = false)}
          >Cancel</button
        >
      </div>
    {/if}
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
      <button class="primary" disabled={busy} onclick={signIn}>Sign in</button>
    {:else}
      <button disabled={refreshing} onclick={refresh}>Refresh</button>
      {#if viewOnly}
        <button disabled={reconnecting || busy} onclick={reconnect}
          >Reconnect</button
        >
      {/if}
      <button disabled={busy || reconnecting} onclick={onSwitch}>Switch</button>
    {/if}
    {#if snapshot.backend !== null}
      <button
        class="danger"
        disabled={busy || reconnecting}
        aria-describedby="disconnect-note"
        onclick={signOutAndDisconnect}>Sign out and disconnect</button
      >
    {/if}
  </div>
  {#if snapshot.backend !== null}
    <p id="disconnect-note" class="muted">
      Signs you out of Google and forgets the tracker in this browser. Your
      spreadsheet is not changed.
    </p>
  {/if}
</section>

<style>
  #disconnect-note {
    margin: 8px 0 0;
  }
</style>
