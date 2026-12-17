<script lang="ts">
  import type { TrackerSnapshot } from "../../service/snapshot";
  import type { StatusMode } from "../../tracker/types";
  import { canWrite } from "../access";
  import { describeError } from "../errors";
  import { getServices } from "../services";
  import { STATUS_EXAMPLES } from "../status-examples";
  import { countChains } from "./chain-count";
  import { describeOutcome } from "./outcome";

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

<section>
  <h2>Status mode</h2>
  {#if writable}
    <fieldset>
      <legend>How statuses are stored</legend>
      <label>
        <input
          type="radio"
          name="status-mode"
          disabled={mode === null || busy}
          checked={selected === "single"}
          onchange={() => choose("single")}
        />
        <span class="option"
          ><span>Single: one status per job</span><span class="muted"
            >{STATUS_EXAMPLES.single}</span
          ></span
        >
      </label>
      <label>
        <input
          type="radio"
          name="status-mode"
          disabled={mode === null || busy}
          checked={selected === "history"}
          onchange={() => choose("history")}
        />
        <span class="option"
          ><span>History: several labels per job</span><span class="muted"
            >{STATUS_EXAMPLES.history}</span
          ></span
        >
      </label>
    </fieldset>
  {:else}
    {#if mode !== null}
      <p>
        {mode === "history"
          ? "History: several labels per job"
          : "Single: one status per job"}
      </p>
    {/if}
  {/if}
  <p role="alert">{warning}</p>
  {#if confirming && writable}
    <div class="actions">
      <button class="primary" onclick={confirm}>Switch to single</button>
      <button onclick={cancel}>Cancel</button>
    </div>
  {/if}
  <p role="status">{message}</p>
</section>

<style>
  /* Option text with a muted example line under it. */
  .option {
    display: grid;
    gap: 2px;
  }
</style>
