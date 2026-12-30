/** The storage UI contract (extension points HLD §4.2): what the pages say and do differently per storage. */
import type { Component } from "svelte";
import type { WayOut } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Services } from "@/ui/shared/services";

/** Every text that speaks about the storage (excel PRD §8). */
export interface Words {
  /** The storage type beside the tracker's name. */
  type: string;
  /** What the user calls the tracker in a sentence. */
  place: "sheet" | "file";
  /** The link to the tracker, and to one job's row; unseen where `link` answers null. */
  openTracker: string;
  openRow: string;
  trackerDescription: string;
  statusesDescription: string;
  addingJobsDescription: string;
  jobSitesDescription: string;
  boardDescription: string;
  /** Beside a site switch whose choice cannot be saved. */
  siteNotSaved: string;
  /** Who can read what is kept under My details. */
  detailsNote: string;
  /** Set-up: takes a file that is no tracker yet. */
  useThis: string;
  refreshTip: string;
  unreachable: string;
  /** The popup over a view-only tracker, and over a lapsed sign-in. */
  viewOnly: string;
  signInToAdd: string;
  /** The Tracker section over a lapsed sign-in. */
  signedOut: string;
  /** The popup's status after the question for access was answered with no. */
  accessNeeded: (name: string) => string;
  movedConflict: (company: string) => string;
  duplicateCard: string;
  /** "Already in your tracker", in the popup and in the board's dialog. */
  duplicateInPopup: string;
  duplicateOnBoard: string;
  formulaNote: string;
  typedNote: string;
  conflictNote: string;
}

export type OutButton =
  "Try again" | "Sign in" | "Allow" | "Set up tracker" | "Set up again";

/** What the pages show for one way out; `button` null: there is nothing to press. */
export interface WayOutText {
  text: string;
  button: OutButton | null;
}

export interface StorageUi {
  words: Words;
  /** The tracker, and one of its rows, as pages a browser can open; null: there is none. */
  link: {
    tracker(s: Pick<TrackerSnapshot, "source">): string | null;
    row(
      s: Pick<TrackerSnapshot, "source" | "mainTabId">,
      row: number,
    ): string | null;
  };
  /** Text and button per way out; `asking`: the browser shows its question for access. */
  out: Record<WayOut, (s: TrackerSnapshot, asking?: boolean) => WayOutText>;
  /** The click behind the `signIn` button; call it first in the click, to keep its user activation. */
  signIn(services: Pick<Services, "auth" | "rpc">): Promise<void>;
  /** Read again each time a page opens or is shown, and watched once a second. */
  watched: boolean;
  /** Ask the browser for access before a change is sent. */
  asksAccess: boolean;
}

export interface AccountSectionProps {
  snapshot: TrackerSnapshot;
  /** Another button on the page is working. */
  disabled?: boolean;
  /** The tracker was disconnected; gets the worker's new snapshot. */
  onDisconnected?: (s: TrackerSnapshot) => void;
}

/** The parts only Settings shows. Kept apart from `StorageUi`, so the popup and the board do not bundle them. */
export interface StorageSettingsUi {
  /** What the Tracker section adds under the name. */
  trackerBlock: Component | null;
  /** The section that signs out or disconnects. */
  accountSection: Component<AccountSectionProps>;
}
