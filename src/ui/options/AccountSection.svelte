<script lang="ts">
  import type { TrackerSnapshot } from "../../service/snapshot";
  import { describeError } from "../errors";
  import Section from "../kit/Section.svelte";
  import { getServices } from "../services";

  type Props = {
    snapshot: TrackerSnapshot;
    /** The tracker was disconnected; gets the worker's new snapshot. */
    onDisconnected?: (s: TrackerSnapshot) => void;
  };
  let { snapshot, onDisconnected }: Props = $props();
  const { rpc, auth } = getServices();

  let busy = $state(false);
  let problem = $state("");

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
</script>

{#if snapshot.backend !== null}
  <Section title="Account" description="Signed in with Google.">
    <div class="stack">
      <button
        class="danger"
        disabled={busy}
        aria-describedby="disconnect-note"
        onclick={signOutAndDisconnect}>Sign out and disconnect</button
      >
      <p id="disconnect-note" class="muted">
        Signs you out of Google and forgets the tracker in this browser. Your
        spreadsheet is not changed.
      </p>
      <p role="alert">{problem}</p>
    </div>
  </Section>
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
