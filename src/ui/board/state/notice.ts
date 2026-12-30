/** The notice line of PRD §5.2: the first condition that applies. */
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fileNotice } from "@/ui/file/problem-text";
import { wordsFor } from "@/ui/file/words";
import { clock } from "@/ui/shared/clock";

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
  action:
    "Settings" | "Sign in" | "Try again" | "Allow" | "Set up again" | null;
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
  /** Chrome is asking for access to the file. */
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
  if (s.error?.code === "AuthExpired") {
    return {
      kind: "signIn",
      text: "Signed out of Google. Sign in to save changes and see the latest copy.",
      action: "Sign in",
    };
  }
  const waiting = s.waitingWrites ?? 0;
  const file = fileNotice(s, asking);
  if (file !== null)
    return waiting === 0
      ? file
      : { ...file, text: `${file.text} ${waitingText(waiting)}` };
  if (s.error !== undefined) {
    const at = clock(s.loadedAt);
    const { unreachable } = wordsFor(s.backend);
    return {
      kind: "readFailed",
      text:
        at === "" ? unreachable : `${unreachable} Showing the copy from ${at}.`,
      action: "Try again",
    };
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
