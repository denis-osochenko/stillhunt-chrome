/** The storage UI contract (extension points HLD §4.2): what the pages say and do differently per storage. */
import type { Component } from "svelte";
import type { BackendType, TrackerPreview } from "@/backends/types";
import type { WayOut } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { StatusMode } from "@/tracker/types";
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

export type Step =
  | "storage"
  | "signIn"
  | "newOrExisting"
  | "statusMode"
  | "excelChoose"
  | "excelNew"
  | "excelAccess"
  | "excelRefused"
  | "working"
  | "confirmOpen"
  | "readOnlyConfirm"
  | "readOnlyRefused"
  | "discard"
  | "sites"
  | "done"
  | "error";

export type Folder = { folderId: string; name: string };
export type PickedFile = { fileId: string; name: string };
export type Preview = { file: PickedFile; preview: TrackerPreview };
export type Result = { snapshot: TrackerSnapshot; folderMoveFailed: boolean };
/** Re-runs a failed action; `discard` is true after the user agreed to drop pending writes. */
export type Action = (discard: boolean) => Promise<void>;

/** The tracker that is connected while set-up runs. */
export interface Current {
  backend: BackendType;
  name: string;
  /** An Excel file this computer has never opened. */
  notHere: boolean;
}

/** What set-up's new-tracker steps collect. */
export interface SetupForm {
  statusMode: StatusMode;
  name: string;
  folder: Folder | null;
}

/** The part of set-up's state a storage's flow reads and writes. */
export interface SetupUi {
  /** The storage is checked before its first step. */
  checking: boolean;
  step: Step;
  /** A dialog that picks a file is open. */
  picking: boolean;
  confirm: Preview | null;
}

/** What set-up lends to a storage's flow. */
export interface SetupHost {
  services: Services;
  ui: SetupUi;
  form: SetupForm;
  /** A function: a tracker can arrive by sync while set-up is open. */
  current(): Current | null;
  go(step: Step): void;
  /** The shared error and "Discard pending writes?" steps. */
  fail(e: unknown, again: Action, backTo?: Step): Promise<void>;
  /** The tracker is connected: job sites come next. */
  connected(result: Result): void;
}

/** What set-up's step machine asks of a storage; its own steps use the rest of the flow. */
export interface SetupFlow {
  /** False: this browser cannot use the storage. */
  supported: boolean;
  /** Its card was clicked. */
  choose(): Promise<void>;
  /** Takes the previewed file that is no tracker yet. */
  useFile(file: PickedFile): Promise<void>;
  pickAnother(): Promise<void>;
  /** Back from one of its own steps. */
  back(): void;
  /** A tracker of another storage was connected in place of one of this storage. */
  leave?(): void;
}

/** What a storage's step reads and calls outside its own flow. */
export interface SetupView {
  readonly step: Step;
  readonly heading: string;
  readonly picking: boolean;
  readonly canCancel: boolean;
  /** True while another tracker is connected: set-up is a switch. */
  readonly switchingFrom: boolean;
  readonly form: SetupForm;
  readonly nameOk: boolean;
  back(): void;
  cancel(): void;
  pickAnother(): Promise<void>;
}

/** A storage's set-up. Only the set-up page bundles it. */
export interface StorageSetupUi<F extends SetupFlow = SetupFlow> {
  /** Its choice on the storage step. */
  card: {
    id: string;
    title: string;
    /** Place among the cards; the first supported one is recommended. */
    order: number;
    lines: string[];
    /** Shown in place of `lines` where the browser cannot use the storage. */
    unsupported: string;
    /** On a switch: how to bring the jobs of another storage here. */
    move: { summary: string; text: string } | null;
  };
  flow: (host: SetupHost) => F;
  /** Its own steps; each gets set-up and the flow. */
  steps: Partial<Record<Step, Component<{ ctl: SetupView; flow: F }>>>;
  /** Where set-up starts for a tracker this computer has never opened. */
  openHere: Step;
  /** Shown while `choose` checks the storage. */
  checking: string;
  /** The done step: the new tracker stayed where it was made. */
  notMoved: (folder: string) => string;
  doneNotes: Component | null;
}
