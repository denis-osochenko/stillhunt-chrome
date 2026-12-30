/** The starting values of the onboarding controller's reactive state (it wraps them in `$state`). */
import type { BackendType } from "@/backends/types";
import { trackerTitle } from "@/tracker/title";
import type { ErrorCopy } from "@/ui/shared/error-text";
import type { Result, SetupForm, SetupUi, Step } from "@/ui/storage/types";

export const initialUi = (step: Step) =>
  ({
    checking: false,
    step,
    picking: false,
    confirm: null as SetupUi["confirm"],
    error: null as { copy: ErrorCopy; backTo: Step } | null,
    discard: null as { count: number | null } | null,
    /** Where the tracker being set up will live. */
    storage: null as BackendType | null,
    result: null as Result | null,
  }) satisfies SetupUi & Record<string, unknown>;

export const initialForm = (): SetupForm => ({
  statusMode: "history",
  name: trackerTitle(new Date()),
  folder: null,
});
