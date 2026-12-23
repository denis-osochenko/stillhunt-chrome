<script lang="ts">
  import { PRODUCT_NAME } from "@/config";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import { describeError } from "@/ui/shared/error-text";
  import { isExcel } from "@/ui/shared/excel-tracker";
  import Section from "@/ui/kit/Section.svelte";
  import { getServices } from "@/ui/shared/services";

  type Props = {
    snapshot: TrackerSnapshot;
    /** Another button on the page is working; Sign out waits. */
    disabled?: boolean;
    /** The tracker was disconnected; gets the worker's new snapshot. */
    onDisconnected?: (s: TrackerSnapshot) => void;
  };
  let { snapshot, disabled = false, onDisconnected }: Props = $props();
  const { rpc, auth } = getServices();

  let busy = $state(false);
  let problem = $state("");

  const excel = $derived(isExcel(snapshot));
  const description = $derived(
    snapshot.backend !== "google-sheets"
      ? "Connected to a tracker."
      : snapshot.error?.code === "AuthExpired"
        ? "Signed out of Google."
        : "Signed in with Google.",
  );

  /**
   * Signs out of Google (Sheets only), then forgets the tracker; the page re-enters onboarding.
   * An Excel file is only forgotten: Never signs in to Google for it (excel PRD §6).
   */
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
</script>

{#if snapshot.backend !== null}
  {#if excel}
    <Section title="Disconnect" description="Connected to a tracker file.">
      <div class="stack">
        <button
          class="danger"
          disabled={busy || disabled}
          aria-describedby="disconnect-note"
          onclick={signOutAndDisconnect}
        >
          Disconnect
        </button>
        <p id="disconnect-note" class="muted">
          {PRODUCT_NAME} forgets this file. The file itself is not changed.
        </p>
        <p role="alert">{problem}</p>
      </div>
    </Section>
  {:else}
    <Section title="Account" {description}>
      <div class="stack">
        <button
          class="danger"
          disabled={busy || disabled}
          aria-describedby="disconnect-note"
          onclick={signOutAndDisconnect}
        >
          Sign out and disconnect
        </button>
        <p id="disconnect-note" class="muted">
          Signs you out of Google and forgets the tracker in this browser. Your
          spreadsheet is not changed.
        </p>
        <p role="alert">{problem}</p>
      </div>
    </Section>
  {/if}
{/if}

<style>
  .stack {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sh-space-3);
  }
  .stack p {
    margin: 0;
  }
</style>
