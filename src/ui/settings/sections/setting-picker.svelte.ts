// add-page HLD §8, board HLD §9.2: a select that saves a tracker setting.
// A pick shows while its save is in flight and until the next load shows the sheet's value.
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { SettingKey } from "@/tracker/settings";
import type { Services } from "@/ui/shared/services";
import { createSaveMessage } from "../save-message.svelte";

/** The choices with `n` added in order when it is not one of them. */
export function withCurrent(choices: readonly number[], n: number): number[] {
  return choices.includes(n)
    ? [...choices]
    : [...choices, n].sort((a, b) => a - b);
}

export function createSettingPicker(o: {
  rpc: Services["rpc"];
  snapshot: () => TrackerSnapshot;
  keys: readonly SettingKey[];
}) {
  let picked = $state<Partial<Record<SettingKey, string>>>({});
  let busy = $state(false);
  const message = createSaveMessage(o.snapshot);

  // A string, so a new snapshot object with the same values changes nothing.
  const loaded = $derived.by(() => {
    const s = o.snapshot();
    return JSON.stringify([
      s.loadedAt,
      s.source?.id,
      ...o.keys.map((k) => s.schema?.settings?.[k]),
    ]);
  });
  $effect.pre(() => {
    void loaded;
    picked = {};
  });

  async function save(key: SettingKey, value: string): Promise<void> {
    if (busy) return;
    busy = true;
    message.clear();
    picked = { ...picked, [key]: value };
    let kept = false;
    try {
      const out = await o.rpc("tracker.setSetting", { key, value });
      message.outcome(out);
      // A queued change stays picked until the next successful load shows the sheet's value.
      kept = out.status !== "failed";
    } catch (e) {
      message.error(e);
    } finally {
      busy = false;
      if (!kept) picked = { ...picked, [key]: undefined };
    }
  }

  return {
    get picked() {
      return picked;
    },
    get busy() {
      return busy;
    },
    get message() {
      return message.text;
    },
    save,
  };
}
