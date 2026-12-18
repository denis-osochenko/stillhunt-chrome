<script lang="ts">
  import type { TrackerSnapshot } from "../../service/snapshot";
  import type { StatusMode } from "../../tracker/types";
  import { canWrite } from "../access";
  import { describeError } from "../errors";
  import { getServices } from "../services";
  import Section from "../kit/Section.svelte";
  import { countChains } from "./chain-count";
  import { describeOutcome } from "./outcome";

  // What the Status cell of one job looks like in each mode (add-page HLD §9).
  const EXAMPLES: Record<StatusMode, string> = {
    single: "Tech interview",
    history: "Applied, Recruiter screen, Tech interview",
  };

  type Props = { snapshot: TrackerSnapshot };
  let { snapshot }: Props = $props();
  const { rpc } = getServices();

  // add-page HLD §8: write controls only when the tracker is writable.
  const writable = $derived(canWrite(snapshot));
  const mode = $derived(snapshot.schema?.statusMode ?? null);
  const chains = $derived(countChains(snapshot.rows));
  // What the radios show; follows the snapshot, and is put back when a change is not made.
  let selected = $derived<StatusMode>(mode ?? "single");
  let confirming = $state(false);
  const warning = $derived(
    !confirming
      ? ""
      : chains === 1
        ? "1 row has a status history. It stays as it is until its status next changes, then the whole cell is replaced."
        : `${chains} rows have a status history. They stay as they are until their status next changes, then the whole cell is replaced.`,
  );
  let busy = $state(false);
  let message = $state("");

  async function apply(next: StatusMode) {
    busy = true;
    message = "";
    let kept = false;
    try {
      const out = await rpc("tracker.setStatusMode", { mode: next });
      message = describeOutcome(out) ?? "";
      // A queued change is kept: the radio shows what will be saved.
      kept = out.status !== "failed";
    } catch (e) {
      message = describeError(e).message;
    } finally {
      busy = false;
      if (!kept) selected = mode ?? "single";
    }
  }

  function choose(next: StatusMode) {
    if (busy) return;
    if (next === mode) {
      confirming = false;
      selected = mode ?? "single";
      return;
    }
    selected = next;
    if (next === "single" && mode === "history" && chains > 0) {
      confirming = true;
      return;
    }
    void apply(next);
  }

  function confirm() {
    confirming = false;
    void apply("single");
  }

  function cancel() {
    confirming = false;
    selected = mode ?? "single";
  }
</script>

<Section
  title="Status history"
  description="How a status change is written to the Status column."
>
  {#if writable}
    <fieldset>
      <legend class="sr-only">Status history</legend>
      <label class="choice" class:selected={selected === "single"}>
        <input
          type="radio"
          name="status-mode"
          disabled={mode === null || busy}
          checked={selected === "single"}
          onchange={() => choose("single")}
        />
        <span class="option">
          <span class="name">Replace: one status per job</span><span
            class="muted"
          >
            {EXAMPLES.single}
          </span>
        </span>
      </label>
      <label class="choice" class:selected={selected === "history"}>
        <input
          type="radio"
          name="status-mode"
          disabled={mode === null || busy}
          checked={selected === "history"}
          onchange={() => choose("history")}
        />
        <span class="option">
          <span class="name">Keep history: every status, newest last</span><span
            class="muted"
          >
            {EXAMPLES.history}
          </span>
        </span>
      </label>
    </fieldset>
  {:else if mode !== null}
    <p>
      {mode === "history"
        ? "Keep history: every status, newest last"
        : "Replace: one status per job"}
    </p>
  {/if}
  <p role="alert">{warning}</p>
  {#if confirming && writable}
    <div class="actions">
      <button class="primary" onclick={confirm}>
        Switch to one status per job
      </button>
      <button onclick={cancel}>Cancel</button>
    </div>
  {/if}
  <p role="status">{message}</p>
</Section>

<style>
  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
  }
  .choice {
    display: flex;
    align-items: flex-start;
    gap: var(--sh-space-3);
    padding: var(--sh-space-3) var(--sh-space-4);
    border: 1.5px solid var(--sh-line);
    border-radius: var(--sh-radius-lg);
    cursor: pointer;
  }
  .choice.selected {
    background: var(--sh-surface);
    border-color: var(--sh-focus);
  }
  .choice input {
    margin-top: var(--sh-space-1);
    width: 18px;
    height: 18px;
  }
  .option {
    display: grid;
    gap: var(--sh-space-1);
  }
  .name {
    font-size: var(--sh-text-md);
    font-weight: var(--sh-weight-bold);
  }
  /* Plain text only: the alert and status regions keep their own spacing from base.css. */
  p:not([role]) {
    margin: 0;
  }
</style>
