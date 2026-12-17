<script lang="ts">
  import { onDestroy } from "svelte";
  import { PRODUCT_NAME } from "../../config";
  import Mark from "../Mark.svelte";
  import { getServices } from "../services";
  import { createOnboarding } from "./controller.svelte";
  import ChooseStep from "./steps/ChooseStep.svelte";
  import ConfirmOpenStep from "./steps/ConfirmOpenStep.svelte";
  import DiscardStep from "./steps/DiscardStep.svelte";
  import DoneStep from "./steps/DoneStep.svelte";
  import ErrorStep from "./steps/ErrorStep.svelte";
  import NewTrackerStep from "./steps/NewTrackerStep.svelte";
  import ReadOnlyConfirmStep from "./steps/ReadOnlyConfirmStep.svelte";
  import ReadOnlyRefusedStep from "./steps/ReadOnlyRefusedStep.svelte";
  import SignInStep from "./steps/SignInStep.svelte";
  import WorkingStep from "./steps/WorkingStep.svelte";

  type Props = {
    /** Shown on the first steps when the page was opened to switch trackers. */
    onCancel?: () => void;
    /** Shown on the done step. */
    onFinished?: () => void;
  };
  let { onCancel, onFinished }: Props = $props();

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
    setTitle: (title) => {
      document.title = title;
    },
  });
</script>

<main>
  <h1><Mark />Set up {PRODUCT_NAME}</h1>

  {#if ctl.checking}
    <p role="status">Checking sign-in…</p>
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
  {:else if ctl.step === "done"}
    <DoneStep {ctl} />
  {:else}
    <ErrorStep {ctl} />
  {/if}
</main>
