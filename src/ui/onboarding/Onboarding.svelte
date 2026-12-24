<script lang="ts">
  import { onDestroy } from "svelte";
  import { getServices } from "@/ui/shared/services";
  import type { TrackerSnapshot } from "@/service/contract/snapshot";
  import { createOnboarding } from "./controller.svelte";
  import ChooseFileStep from "./storage/ChooseFileStep.svelte";
  import FileRefusedStep from "./storage/FileRefusedStep.svelte";
  import NewFileStep from "./storage/NewFileStep.svelte";
  import StorageStep from "./storage/StorageStep.svelte";
  import Progress from "./Progress.svelte";
  import { progressStep } from "./progress";
  import ChooseStep from "./steps/ChooseStep.svelte";
  import ConfirmOpenStep from "./steps/ConfirmOpenStep.svelte";
  import DiscardStep from "./steps/DiscardStep.svelte";
  import DoneStep from "./steps/DoneStep.svelte";
  import ErrorStep from "./steps/ErrorStep.svelte";
  import NewTrackerStep from "./steps/NewTrackerStep.svelte";
  import ReadOnlyConfirmStep from "./steps/ReadOnlyConfirmStep.svelte";
  import ReadOnlyRefusedStep from "./steps/ReadOnlyRefusedStep.svelte";
  import SitesStep from "./steps/SitesStep.svelte";
  import SignInStep from "./steps/SignInStep.svelte";
  import WorkingStep from "./steps/WorkingStep.svelte";

  type Props = {
    /** The tracker connected when set-up opened. */
    snapshot?: TrackerSnapshot | null;
    /** Shown on the first steps when the page was opened to switch trackers. */
    onCancel?: () => void;
    /** Shown on the done step. */
    onFinished?: () => void;
  };
  let { snapshot, onCancel, onFinished }: Props = $props();

  const previousTitle = document.title;
  onDestroy(() => {
    document.title = previousTitle;
  });

  // Getters: the callbacks are read when used, so a changed prop is seen.
  // svelte-ignore state_referenced_locally
  const ctl = createOnboarding(getServices(), {
    snapshot,
    get onCancel() {
      return onCancel;
    },
    get onFinished() {
      return onFinished;
    },
    setTitle: (title) => {
      document.title = title;
    },
  });
</script>

<main>
  <Progress current={progressStep(ctl.step, ctl.error?.backTo)} />

  {#if ctl.checking}
    <p role="status">Checking sign-in…</p>
  {:else if ctl.step === "storage"}
    <StorageStep {ctl} />
  {:else if ctl.step === "chooseFile"}
    <ChooseFileStep {ctl} />
  {:else if ctl.step === "newFile"}
    <NewFileStep {ctl} />
  {:else if ctl.step === "fileRefused" || ctl.step === "accessRefused"}
    <FileRefusedStep {ctl} />
  {:else if ctl.step === "signIn"}
    <SignInStep {ctl} />
  {:else if ctl.step === "newOrExisting"}
    <ChooseStep {ctl} />
  {:else if ctl.step === "statusMode"}
    <NewTrackerStep {ctl} />
  {:else if ctl.step === "working"}
    <WorkingStep {ctl} />
  {:else if ctl.step === "confirmOpen"}
    <ConfirmOpenStep {ctl} />
  {:else if ctl.step === "readOnlyConfirm"}
    <ReadOnlyConfirmStep {ctl} />
  {:else if ctl.step === "readOnlyRefused"}
    <ReadOnlyRefusedStep {ctl} />
  {:else if ctl.step === "discard"}
    <DiscardStep {ctl} />
  {:else if ctl.step === "sites"}
    <SitesStep {ctl} />
  {:else if ctl.step === "done"}
    <DoneStep {ctl} />
  {:else}
    <ErrorStep {ctl} />
  {/if}
</main>

<style>
  main {
    /* 520px column; on narrow windows it keeps a side margin instead of touching the edges. */
    width: min(var(--sh-narrow-w), calc(100% - 2 * var(--sh-space-4)));
    margin: 0 auto;
    padding-top: var(--sh-space-7);
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-5);
    font-size: var(--sh-text-md);
    line-height: var(--sh-leading);
  }

  /* Blocks are spaced by the column gap, not by their own margins. */
  main :global(:is(h2, p, form, .actions, details)) {
    margin: 0;
  }

  main :global(h2) {
    font-size: var(--sh-text-xl);
  }

  main :global(.actions) {
    margin-top: 0;
  }

  main :global(.actions button) {
    min-height: var(--sh-control-lg);
  }

  /* The choice cards of the storage, file and Google choice steps. */
  main :global(.choices) {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: var(--sh-space-3);
  }

  main :global(.choice) {
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sh-space-2);
    padding: var(--sh-space-5);
    min-height: 0;
    border-radius: var(--sh-radius-lg);
    text-align: left;
    font-weight: var(--sh-weight-regular);
    line-height: var(--sh-leading);
    background: var(--sh-surface);
  }

  main :global(.choice:hover:not(:disabled)) {
    background: var(--sh-surface);
    border-color: var(--sh-heading);
  }

  main :global(.title) {
    font-size: var(--sh-text-md);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-heading);
  }

  main :global(.desc) {
    font-size: var(--sh-text-sm);
    color: var(--sh-muted);
  }
</style>
