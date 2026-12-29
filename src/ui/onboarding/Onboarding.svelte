<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { getServices } from "@/ui/shared/services";
  import { createOnboarding } from "./controller.svelte";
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
  import FilePermissionStep from "./storage/FilePermissionStep.svelte";
  import FileRefusedStep from "./storage/FileRefusedStep.svelte";
  import NewFileStep from "./storage/NewFileStep.svelte";
  import StorageStep from "./storage/StorageStep.svelte";
  import type { OnboardingOptions } from "./types";

  type Props = {
    /** Shown on the first steps when the page was opened to switch trackers. */
    onCancel?: () => void;
    /** Shown on the done step. */
    onFinished?: () => void;
    /** The tracker file this computer never opened (Excel storage PRD §7.3). */
    elsewhere?: OnboardingOptions["elsewhere"];
    /** Set when the page was opened to switch trackers. */
    switching?: OnboardingOptions["switching"];
  };
  let { onCancel, onFinished, elsewhere, switching }: Props = $props();

  const previousTitle = document.title;
  onDestroy(() => {
    document.title = previousTitle;
  });

  // Getters: the callbacks are read when used, so a changed prop is seen.
  // The controller reads these at the start; a tracker heard of later is told below.
  // svelte-ignore state_referenced_locally
  const start = { elsewhere, switching };
  const ctl = createOnboarding(getServices(), {
    ...start,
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
  $effect(() => {
    const found = elsewhere;
    if (found) untrack(() => ctl.foundElsewhere(found));
  });
</script>

<main>
  <Progress current={progressStep(ctl.step, ctl.error?.backTo)} />

  {#if ctl.checking}
    <p role="status">Checking sign-in…</p>
  {:else if ctl.step === "storage"}
    <StorageStep {ctl} />
  {:else if ctl.step === "newFile"}
    <NewFileStep {ctl} />
  {:else if ctl.step === "filePermission"}
    <FilePermissionStep {ctl} />
  {:else if ctl.step === "fileRefused"}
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
</style>
