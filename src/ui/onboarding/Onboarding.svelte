<script lang="ts">
  import { onDestroy } from "svelte";
  import { getServices } from "@/ui/shared/services";
  import { createOnboarding } from "./controller.svelte";
  import Progress from "./Progress.svelte";
  import { progressStep } from "./progress";
  import type { Current, OnboardingOptions } from "./types";
  import { setupPartsOf } from "@/ui/storage/setup";
  import ConfirmOpenStep from "./steps/ConfirmOpenStep.svelte";
  import DiscardStep from "./steps/DiscardStep.svelte";
  import DoneStep from "./steps/DoneStep.svelte";
  import ErrorStep from "./steps/ErrorStep.svelte";
  import SitesStep from "./steps/SitesStep.svelte";
  import StorageStep from "./steps/StorageStep.svelte";
  import WorkingStep from "./steps/WorkingStep.svelte";

  type Props = Pick<OnboardingOptions, "start" | "current"> & {
    /** Shown on the first steps when the page was opened to switch trackers. */
    onCancel?: () => void;
    /** Shown on the done step. */
    onFinished?: () => void;
  };
  let { start, current, onCancel, onFinished }: Props = $props();

  const previousTitle = document.title;
  // A sign-in check can end after set-up was left; the title is not ours by then.
  let left = false;
  onDestroy(() => {
    left = true;
    document.title = previousTitle;
  });

  // Getters: the callbacks are read when used, so a changed prop is seen.
  const ctl = createOnboarding(getServices(), {
    // Read once: the tracker connected when set-up began, not the one it connects.
    // svelte-ignore state_referenced_locally
    start,
    // svelte-ignore state_referenced_locally
    current,
    get onCancel() {
      return onCancel;
    },
    get onFinished() {
      return onFinished;
    },
    setTitle: (title) => {
      if (!left) document.title = title;
    },
  });

  export const untouched = (): boolean => ctl.untouched;
  export const follow = (tracker: Current): void => ctl.follow(tracker);

  const parts = $derived(setupPartsOf(ctl.storage));
  /** The chosen storage's own step; undefined for a shared one. */
  const Own = $derived(parts.steps[ctl.step]);
</script>

<main>
  <Progress current={progressStep(ctl.step, ctl.error?.backTo)} />

  {#if ctl.checking}
    <p role="status">{parts.checking}</p>
  {:else if Own && ctl.storage}
    <Own {ctl} flow={ctl.flowOf(ctl.storage)} />
  {:else if ctl.step === "storage"}
    <StorageStep {ctl} />
  {:else if ctl.step === "working"}
    <WorkingStep {ctl} />
  {:else if ctl.step === "confirmOpen"}
    <ConfirmOpenStep {ctl} />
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

  main :global(.choices) {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: var(--sh-space-3);
  }

  main :global(.actions button) {
    min-height: var(--sh-control-lg);
  }
</style>
