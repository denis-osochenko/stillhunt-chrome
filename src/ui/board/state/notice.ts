/** The notice line of PRD §5.2: the first condition that applies. */
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { clockTime, fileNotice, trackerWord } from "@/ui/shared/tracker-words";

export interface Notice {
  kind: "file" | "readOnly" | "signIn" | "readFailed" | "pending" | "siteNudge";
  text: string;
  /** Label of the button, null when the notice has none. */
  action:
    "Settings" | "Sign in" | "Try again" | "Allow" | "Set up again" | null;
  /** Second button; only the site nudge has one. */
  secondary?: "Not here";
  /** The site a siteNudge is for. */
  siteId?: string;
}

export function noticeOf(
  s: TrackerSnapshot | null,
  nudge: { siteId: string; name: string } | null = null,
): Notice | null {
  if (s === null) return null;
  // Excel PRD §7: a file state also makes the tracker read-only, and says more.
  const file = fileNotice(s);
  if (file !== null)
    return { kind: "file", text: file.text, action: file.action };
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
  if (s.error !== undefined) {
    const at = clockTime(s.loadedAt);
    const word = trackerWord(s);
    return {
      kind: "readFailed",
      text:
        at === ""
          ? `Couldn't reach your ${word}.`
          : `Couldn't reach your ${word}. Showing the copy from ${at}.`,
      action: "Try again",
    };
  }
  const waiting = s.waitingWrites ?? 0;
  if (waiting > 0) {
    const one = waiting === 1;
    return {
      kind: "pending",
      text: one
        ? "1 change waiting to be saved. It will be saved when the tracker is reachable."
        : `${waiting} changes waiting to be saved. They will be saved when the tracker is reachable.`,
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
