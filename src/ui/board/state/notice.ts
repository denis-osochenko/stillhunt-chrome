/** The notice line of PRD §5.2: the first condition that applies. */
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  accessNoticeText,
  excelFileState,
  fileProblemText,
} from "@/ui/shared/file-problem";

export interface Notice {
  kind:
    | "readOnly"
    | "signIn"
    | "readFailed"
    | "pending"
    | "siteNudge"
    | "fileAccess"
    | "fileProblem";
  text: string;
  /** Label of the button, null when the notice has none. */
  action:
    "Settings" | "Sign in" | "Try again" | "Allow" | "Set up again" | null;
  /** Second button; only the site nudge has one. */
  secondary?: "Not here";
  /** The site a siteNudge is for. */
  siteId?: string;
}

const pad = (n: number): string => String(n).padStart(2, "0");

function clock(ms: number | null): string {
  if (ms === null) return "";
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function noticeOf(
  s: TrackerSnapshot | null,
  nudge: { siteId: string; name: string } | null = null,
): Notice | null {
  if (s === null) return null;
  // PRD §7.1, §7.2: the Excel file's own states come first.
  const file = excelFileState(s);
  if (file?.kind === "access")
    return {
      kind: "fileAccess",
      text: accessNoticeText(file.name),
      action: "Allow",
    };
  if (file !== null)
    return {
      kind: "fileProblem",
      text: fileProblemText(file),
      action: "Set up again",
    };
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
