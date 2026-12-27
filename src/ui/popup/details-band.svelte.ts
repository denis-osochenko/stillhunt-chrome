/** my-details HLD §7.1: what the popup's band shows, and the copy of one detail. */
import { tick } from "svelte";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { hasValue, shownDetails, type Detail } from "@/tracker/details";
import { canWrite } from "@/ui/shared/can-write";
import type { View } from "./controller.svelte";

/** How long the outcome of a copy shows. */
const OUTCOME_MS = 2000;

export type Band =
  | { kind: "hidden" }
  | { kind: "list"; details: Detail[]; edit: boolean }
  /** No value filled in, and the user can fill one in. */
  | { kind: "empty" };

const HIDDEN: Band = { kind: "hidden" };

export function bandFor(view: View, snapshot: TrackerSnapshot | null): Band {
  if (view === "loading" || view === "setup" || snapshot === null)
    return HIDDEN;
  // `undefined`: the stored copy says nothing about the tab.
  const all = shownDetails(snapshot);
  if (all === undefined) return HIDDEN;
  const details = all.filter(hasValue);
  const edit = canWrite(snapshot) && view !== "signin";
  if (details.length > 0) return { kind: "list", details, edit };
  return edit ? { kind: "empty" } : HIDDEN;
}

/** The last copy and how it went; null at rest. */
export type Copy = { name: string; ok: boolean } | null;

export function createCopier(write: (text: string) => Promise<void>) {
  let last = $state<Copy>(null);
  let newest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Call it from the click itself: the clipboard wants the user's gesture. */
  async function copy(d: Detail): Promise<void> {
    const mine = ++newest;
    clearTimeout(timer);
    last = null;
    let ok = true;
    try {
      await write(d.value);
    } catch {
      ok = false;
    }
    // The live region is empty for a moment, so the same words are announced again.
    await tick();
    if (mine !== newest) return;
    last = { name: d.name, ok };
    timer = setTimeout(() => (last = null), OUTCOME_MS);
  }

  return {
    get last() {
      return last;
    },
    copy,
    destroy() {
      newest++;
      clearTimeout(timer);
    },
  };
}
