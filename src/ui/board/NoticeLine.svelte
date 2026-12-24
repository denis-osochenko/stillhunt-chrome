<!-- board HLD §7: the first applicable notice of PRD §5.2. -->
<script lang="ts">
  import { getServices } from "@/ui/shared/services";
  import { describeError } from "@/ui/shared/error-text";
  import { goTo } from "@/ui/shared/app-view";
  import type { BoardController } from "./state/controller.svelte";

  let {
    ctl,
    onSetUpAgain,
  }: {
    ctl: BoardController;
    /** PRD §7.2: "Set up again" re-enters set-up at the storage choice. */
    onSetUpAgain?: () => void;
  } = $props();
  const { auth, files, rpc } = getServices();
  const notice = $derived(ctl.notice);
  /** PRD §4: a first load that fails shows the error with Try again (no snapshot yet). */
  const firstLoad = $derived(
    ctl.snapshot === null &&
      ctl.loadError !== null &&
      // No tracker connected: the app shell switches to set-up, the board stays empty.
      (ctl.loadError as { code?: string } | undefined)?.code !== "NotConfigured"
      ? describeError(ctl.loadError).message
      : "",
  );
  let failed = $state("");
  // The sign-in problem belongs to the Sign in notice only.
  const problem = $derived(notice?.kind === "signIn" ? failed : "");

  /** getToken(true) must be the click's first call to keep its user activation. */
  async function signIn() {
    failed = "";
    try {
      await auth.getToken(true);
      await rpc("auth.changed", { signedIn: true });
    } catch (e) {
      if ((e as { code?: string } | null)?.code !== "SignInCancelled")
        failed = describeError(e).message;
    }
  }

  /** PRD §7.1: asks for the file's access back in the click, then reads it again. */
  async function allowFile() {
    const s = ctl.snapshot;
    if (s === null || s.source === null) return;
    try {
      if (await files.requestAccess(s.source.id)) await ctl.refresh();
    } catch {
      // The notice stays; the next click asks again.
    }
  }

  function act() {
    // The file states come first: their "Allow" is not the site nudge's.
    if (notice?.kind === "fileAccess") void allowFile();
    else if (notice?.kind === "fileProblem") onSetUpAgain?.();
    else if (notice?.action === "Settings") goTo("settings");
    else if (notice?.action === "Sign in") void signIn();
    else if (notice?.action === "Try again") void ctl.refresh();
    // permissions.request must be the click's first call.
    else if (notice?.action === "Allow" && notice.siteId)
      void ctl.allowSite(notice.siteId);
  }
</script>

{#if firstLoad}
  <div class="notice sh-notice" role="alert">
    <span>{firstLoad}</span>
    <button onclick={() => void ctl.refresh()}>Try again</button>
  </div>
{:else if notice}
  <div class="notice sh-notice" role="status">
    <span>{problem || notice.text}</span>
    {#if notice.action}
      <button onclick={act}>{notice.action}</button>
    {/if}
    {#if notice.secondary && notice.siteId}
      <button onclick={() => void ctl.siteNotHere(notice.siteId ?? "")}>
        {notice.secondary}
      </button>
    {/if}
  </div>
{/if}

<style>
  .notice {
    display: flex;
    align-items: center;
    gap: var(--sh-space-3);
    flex: none;
    border-radius: 0;
    border-width: 0 0 1px;
    padding: var(--sh-space-2) var(--sh-space-4);
    font-size: var(--sh-text-sm);
  }
  .notice span {
    flex: 1;
    min-width: 0;
  }
  button {
    min-height: 32px;
  }
</style>
