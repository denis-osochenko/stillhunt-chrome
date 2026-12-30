/** HLD §9: the onboarding flow as a controller; every transition is an explicit assignment. */
import { PRODUCT_NAME } from "@/config";
import { BACKEND_TYPES, type BackendType } from "@/backends/types";
import { describeError } from "@/ui/shared/error-text";
import { readonlyView } from "@/ui/shared/readonly-view";
import type { Services } from "@/ui/shared/services";
import { storageOf } from "@/ui/storage";
import { SETUP_PARTS, setupPartsOf, storageWithStep } from "@/ui/storage/setup";
import type {
  Action,
  Current,
  Result,
  SetupFlow,
  SetupHost,
  Step,
} from "@/ui/storage/types";
import type { OnboardingOptions } from "./types";
import { headingOf, loadProblemOf } from "./headings";
import { initialForm, initialUi } from "./initial-state";
import { createSitesStep } from "./sites-step.svelte";

export type { Step, OnboardingOptions };

const isCode = (e: unknown, code: string) =>
  (e as { code?: string } | null)?.code === code;

export function createOnboarding(
  services: Services,
  opts: OnboardingOptions = {},
) {
  const { rpc, sites } = services;

  let current = $state.raw(opts.current ?? null);
  const ui = $state(initialUi(opts.start ?? "storage"));
  const form = $state(initialForm());
  const siteStep = createSitesStep(sites);
  // Non-reactive: the action behind Try again, and the one behind "Discard and continue".
  let retryAction: (() => Promise<void>) | null = null;
  let discardAction: (() => Promise<void>) | null = null;
  let discardBack: Step = "newOrExisting";

  const loadProblem = () => loadProblemOf(ui.result);

  const headingFor = (s: Step) =>
    headingOf(s, {
      confirmName: ui.confirm?.file.name ?? "",
      discardCount: ui.discard?.count ?? null,
      loadProblem: loadProblem() !== null,
    });

  function go(next: Step) {
    ui.step = next;
    // A storage's own step is always shown for that storage.
    ui.storage = storageWithStep(next) ?? ui.storage;
    opts.setTitle?.(`${PRODUCT_NAME} – ${headingFor(next)}`);
  }

  async function fail(
    e: unknown,
    again: Action,
    backTo: Step = "newOrExisting",
  ) {
    if (isCode(e, "PendingWrites")) {
      return askDiscard(again, backTo);
    }
    ui.error = { copy: describeError(e), backTo };
    retryAction = () => again(false);
    go("error");
  }

  /** D9: tracker.create/open refused because of queued writes; ask before dropping them. */
  async function askDiscard(again: Action, backTo: Step) {
    let count: number | null = null;
    try {
      count = (await rpc("tracker.load", undefined)).pendingWrites;
    } catch {
      /* the question is asked without a number */
    }
    // The queue emptied on its own (a retry succeeded): nothing to discard.
    if (count === 0) return again(false);
    ui.discard = { count };
    discardBack = backTo;
    discardAction = () => again(true);
    go("discard");
  }

  function connected(result: Result): void {
    const left = current?.backend;
    ui.result = result;
    go("sites");
    void siteStep.load();
    if (left && left !== ui.storage) flows[left].leave?.();
  }

  const host: SetupHost = {
    services,
    ui,
    form,
    current: () => current,
    go,
    fail,
    connected,
  };
  const flows = Object.fromEntries(
    BACKEND_TYPES.map((type) => [type, SETUP_PARTS[type].flow(host)]),
  ) as Record<BackendType, SetupFlow>;
  /** The flow of the chosen storage; null before the choice. */
  const chosen = () => (ui.storage === null ? null : flows[ui.storage]);

  go(ui.step); // the tab title of the first step

  const api = {
    form,
    get nameOk() {
      return form.name.trim() !== "";
    },
    sites: siteStep,
    continueFromSites() {
      go("done");
    },
    get heading() {
      return headingFor(ui.step);
    },
    get loadProblem() {
      return loadProblem();
    },
    get sheetUrl() {
      const snapshot = ui.result?.snapshot;
      return snapshot
        ? storageOf(snapshot.backend).link.tracker(snapshot)
        : null;
    },
    flowOf: (type: BackendType) => flows[type],
    /** True while another tracker is connected: set-up is a switch. */
    get switchingFrom() {
      return current !== null;
    },
    /** A first set-up in which nothing is chosen yet. */
    get untouched() {
      return (
        current === null &&
        ui.step === "storage" &&
        ui.storage === null &&
        !ui.checking
      );
    },
    /** A tracker file, new to this computer, has arrived by sync: set-up is now about it. */
    follow(tracker: Current) {
      current = tracker;
      go(setupPartsOf(tracker.backend).openHere);
    },
    async choose(type: BackendType) {
      if (ui.checking) return;
      ui.storage = type;
      await flows[type].choose();
    },
    get canCancel() {
      return opts.onCancel !== undefined;
    },
    get canFinish() {
      return opts.onFinished !== undefined;
    },
    async retry() {
      const again = retryAction;
      retryAction = null;
      if (again) await again();
    },
    back() {
      retryAction = null;
      const flow = chosen();
      if (ui.step === "error" && ui.error) go(ui.error.backTo);
      else if (flow) flow.back();
      else go("storage");
    },
    async confirmOpen() {
      const c = ui.confirm;
      if (c) await chosen()?.useFile(c.file);
    },
    async pickAnother() {
      ui.confirm = null;
      await chosen()?.pickAnother();
    },
    async discardAndContinue() {
      const go_ = discardAction;
      discardAction = null;
      ui.discard = null;
      if (go_) await go_();
    },
    keepPending() {
      discardAction = null;
      ui.discard = null;
      go(discardBack);
    },
    cancel() {
      opts.onCancel?.();
    },
    finish() {
      opts.onFinished?.();
    },
  };
  // The state is read through getters: components cannot assign it.
  return Object.defineProperties(
    api,
    Object.getOwnPropertyDescriptors(readonlyView(ui)),
  ) as typeof api & Readonly<typeof ui>;
}

export type Onboarding = ReturnType<typeof createOnboarding>;
