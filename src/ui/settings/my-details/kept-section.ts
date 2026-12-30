/** The My details section across the views of the page: what waits for a name outlives the section (my-details HLD §9). */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Services } from "@/ui/shared/services";
import {
  createDetailsController,
  type DetailsController,
} from "./controller.svelte";
import type { MoveFocus } from "./removals.svelte";

interface Kept {
  tracker: string | undefined;
  ctl: DetailsController;
  focus: MoveFocus;
  /** Set while the section is not on screen. */
  unsubscribe: (() => void) | null;
  end: () => void;
}
/** One per page: its services are made once. */
const sections = new WeakMap<Services, Kept>();

function create(services: Services, snapshot: TrackerSnapshot): Kept {
  /** Chrome asks before the page closes. */
  const ask = (e: BeforeUnloadEvent): void => {
    if (kept.ctl.keepsText) e.preventDefault();
  };
  const kept: Kept = {
    tracker: snapshot.source?.id,
    focus: () => {},
    ctl: createDetailsController({
      rpc: services.rpc,
      snapshot,
      focus: (...to) => kept.focus(...to),
    }),
    unsubscribe: null,
    end() {
      kept.unsubscribe?.();
      removeEventListener("beforeunload", ask);
      if (sections.get(services) === kept) sections.delete(services);
    },
  };
  addEventListener("beforeunload", ask);
  sections.set(services, kept);
  return kept;
}

/** The section comes on screen. `close` when it goes. */
export function openSection(
  services: Services,
  snapshot: TrackerSnapshot,
  focus: MoveFocus,
): { ctl: DetailsController; close: () => void } {
  let kept = sections.get(services);
  // What was typed never crosses to another tracker.
  if (kept?.tracker !== snapshot.source?.id) {
    kept?.end();
    kept = undefined;
  }
  const now = kept ?? create(services, snapshot);
  now.unsubscribe?.();
  now.unsubscribe = null;
  now.focus = focus;
  return {
    ctl: now.ctl,
    close() {
      if (now.focus !== focus) return; // opened again already
      now.focus = () => {};
      now.ctl.close();
      if (!now.ctl.keeps) return now.end();
      now.unsubscribe = services.snapshots.subscribe((s) => {
        if (s.source?.id === now.tracker) now.ctl.take(s);
        if (s.source?.id !== now.tracker || !now.ctl.keeps) now.end();
      });
    },
  };
}
