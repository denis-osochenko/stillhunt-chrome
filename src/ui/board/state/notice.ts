/** The notice line of PRD §5.2: the first condition that applies. */
import { PRODUCT_NAME } from "@/config";
import { wayOut } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { storageOf } from "@/ui/storage";
import type { OutButton } from "@/ui/storage/types";

/** The ways out with a notice of their own; any other failure is a failed read. */
const KINDS = {
  signIn: "signIn",
  allow: "fileAccess",
  setUpAgain: "fileProblem",
} as const;

export interface Notice {
  kind:
    | "readOnly"
    | "signIn"
    | "fileAccess"
    | "fileProblem"
    | "readFailed"
    | "pending"
    | "siteNudge";
  text: string;
  /** Label of the button, null when the notice has none. */
  action: OutButton | "Settings" | null;
  /** Second button; only the site nudge has one. */
  secondary?: "Not here";
  /** The site a siteNudge is for. */
  siteId?: string;
}

const waitingText = (n: number): string =>
  `${n} ${n === 1 ? "change" : "changes"} waiting to be saved.`;

export function noticeOf(
  s: TrackerSnapshot | null,
  nudge: { siteId: string; name: string } | null = null,
  /** The browser is asking for access to the tracker. */
  asking = false,
): Notice | null {
  if (s === null) return null;
  if (s.readOnly) {
    return {
      kind: "readOnly",
      text: `“${s.source?.name ?? ""}” is view-only. ${PRODUCT_NAME} can show it but can't move or edit jobs. Ask the owner for edit access, then Reconnect in Settings.`,
      action: "Settings",
    };
  }
  const waiting = s.waitingWrites ?? 0;
  const storage = storageOf(s.backend);
  const way = wayOut(s.error);
  if (way === "signIn" || way === "allow" || way === "setUpAgain") {
    const { text, button } = storage.out[way](s, asking);
    return {
      kind: KINDS[way],
      text:
        way === "signIn" || waiting === 0
          ? text
          : `${text} ${waitingText(waiting)}`,
      action: button,
    };
  }
  if (s.error !== undefined) {
    const { text, button } = storage.out.wait(s);
    return { kind: "readFailed", text, action: button };
  }
  if (waiting > 0) {
    const later = waiting === 1 ? "It" : "They";
    return {
      kind: "pending",
      text: `${waitingText(waiting)} ${later} will be saved when the tracker is reachable.`,
      action: null,
    };
  }
  if (nudge !== null) {
    return {
      kind: "siteNudge",
      text: `${nudge.name} is on in your tracker. Allow it in this browser?`,
      action: "Allow",
      secondary: "Not here",
      siteId: nudge.siteId,
    };
  }
  return null;
}
