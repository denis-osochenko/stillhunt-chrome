/** The notice line of PRD §5.2: the first condition that applies. */
import { PRODUCT_NAME } from "@/config";
import { clock, fileNotice } from "@/ui/shared/file/file-notice";
import type { TrackerSnapshot } from "@/service/contract/snapshot";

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
  /** "status" when not given. */
  role?: "status" | "alert";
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
  const file = fileNotice(s);
  if (file !== null)
    return {
      kind: file.kind === "access" ? "fileAccess" : "fileProblem",
      text: file.text,
      action: file.action,
      role: file.role,
    };
  if (s.error !== undefined) {
    const at = clock(s.loadedAt);
    return {
      kind: "readFailed",
      text:
        at === ""
          ? "Couldn't reach your sheet."
          : `Couldn't reach your sheet. Showing the copy from ${at}.`,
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
