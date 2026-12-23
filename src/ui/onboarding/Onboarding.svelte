<script lang="ts">
  import { onDestroy } from "svelte";
  import type { BackendType } from "@/backends/types";
  import { getServices } from "@/ui/shared/services";
  import { createOnboarding } from "./controller.svelte";
  import Progress from "./Progress.svelte";
  import { progressStep } from "./progress";
  import ChooseStep from "./google/ChooseStep.svelte";
  import ConfirmOpenStep from "./google/ConfirmOpenStep.svelte";
  import NewTrackerStep from "./google/NewTrackerStep.svelte";
  import ReadOnlyConfirmStep from "./google/ReadOnlyConfirmStep.svelte";
  import ReadOnlyRefusedStep from "./google/ReadOnlyRefusedStep.svelte";
  import SignInStep from "./google/SignInStep.svelte";
  import ExcelChoiceStep from "./excel/ExcelChoiceStep.svelte";
  import ExcelConfirmStep from "./excel/ExcelConfirmStep.svelte";
  import ExcelDoneStep from "./excel/ExcelDoneStep.svelte";
  import ExcelNewStep from "./excel/ExcelNewStep.svelte";
  import ExcelProblemStep from "./excel/ExcelProblemStep.svelte";
  import DiscardStep from "./steps/DiscardStep.svelte";
  import DoneStep from "./steps/DoneStep.svelte";
  import ErrorStep from "./steps/ErrorStep.svelte";
  import SitesStep from "./steps/SitesStep.svelte";
  import StorageStep from "./steps/StorageStep.svelte";
  import WorkingStep from "./steps/WorkingStep.svelte";

  type Props = {
    /** Shown when set-up can be left: a switch, or set-up opened on a connected tracker. */
    onCancel?: () => void;
    /** Shown on the done step. */
    onFinished?: () => void;
    /** The tracker connected now, if any: set-up then is a switch (excel PRD §6). */
    currentBackend?: BackendType | null;
    /** A stored Excel tracker this computer has no file for: set-up starts at Create or open (excel PRD §7.3). */
    storedFile?: { name: string } | null;
  };
  let { onCancel, onFinished, currentBackend, storedFile }: Props = $props();

  const previousTitle = document.title;
  onDestroy(() => {
    document.title = previousTitle;
  });

  // Getters: the callbacks are read when used, so a changed prop is seen.
  const ctl = createOnboarding(getServices(), {
    get onCancel() {
      return onCancel;
    },
    get onFinished() {
      return onFinished;
    },
    get currentBackend() {
      return currentBackend;
    },
    get storedFile() {
      return storedFile;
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
  {:else if ctl.step === "excelChoice"}
    <ExcelChoiceStep {ctl} />
  {:else if ctl.step === "excelNew"}
    <ExcelNewStep {ctl} />
  {:else if ctl.step === "excelConfirm"}
    <ExcelConfirmStep {ctl} />
  {:else if ctl.step === "excelProblem"}
    <ExcelProblemStep {ctl} />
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
    {#if ctl.result?.snapshot.backend === "excel"}
      <ExcelDoneStep {ctl} />
    {:else}
      <DoneStep {ctl} />
    {/if}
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
