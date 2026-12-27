// my-details HLD §4.13: one list per page and tracker; it outlives the section, which goes when the page shows the board.
import type { Services } from "@/ui/shared/services";
import { createDetailsList, type DetailsList } from "./list.svelte";

export interface KeptList {
  readonly list: DetailsList;
  /** The section is on the page; `current` is false once that shows another tracker. */
  show(current: () => boolean): void;
  hide(): void;
}

interface Kept extends KeptList {
  tracker: string | undefined;
  readonly dropped: boolean;
  drop(): void;
}
const kept = new WeakMap<Services, Kept>();

function keep(services: Services, tracker: string | undefined): Kept {
  let current = () => true;
  let dropped = false;
  let stop = () => {};
  let hidden = false;
  const list = createDetailsList({
    rpc: services.rpc,
    current: () => !dropped && current(),
  });
  const close = () => list.flush();
  window.addEventListener("pagehide", close);
  return {
    tracker,
    list,
    get dropped() {
      return dropped;
    },
    show(isCurrent) {
      stop();
      hidden = false;
      current = isCurrent;
      list.show();
    },
    hide() {
      const still = current();
      list.hide();
      if (dropped) return;
      if (!still) return this.drop();
      // Disconnected or switched: what the list offers is gone with the tracker's notes.
      stop = services.snapshots.subscribe((s) => {
        if (s.source?.id !== tracker) this.drop();
      });
      hidden = true;
      // The snapshot of a disconnect is stored before the section goes, so no push follows it.
      void services.snapshots.read().then(
        (s) => {
          if (hidden && s !== null && s.source?.id !== tracker) this.drop();
        },
        () => {},
      );
    },
    drop() {
      dropped = true;
      stop();
      window.removeEventListener("pagehide", close);
    },
  };
}

/** The page's list for the tracker: the same one until the tracker changes. */
export function keptList(
  services: Services,
  tracker: string | undefined,
): KeptList {
  const last = kept.get(services);
  if (last && last.tracker === tracker && !last.dropped) return last;
  last?.drop();
  const next = keep(services, tracker);
  kept.set(services, next);
  return next;
}
