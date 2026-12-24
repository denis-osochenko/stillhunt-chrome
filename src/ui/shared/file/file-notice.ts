// What a page says about a tracker file it cannot use (excel PRD §7).
import type { TrackerSnapshot } from "@/service/contract/snapshot";

export interface FileNotice {
  kind: "access" | "problem";
  role: "status" | "alert";
  text: string;
  action: "Allow" | "Set up again";
}

export const ALLOW_ADVICE =
  "If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.";

const pad = (n: number): string => String(n).padStart(2, "0");

/** "14:02", or "" without a time. */
export function clock(ms: number | null): string {
  if (ms === null) return "";
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const notHereText = (name: string): string =>
  `Your tracker is the Excel file “${name}”. Open it on this computer.`;

export function fileNotice(s: TrackerSnapshot | null): FileNotice | null {
  if (s?.error?.code === "FileAccess")
    return {
      kind: "access",
      role: "status",
      text: `Allow access to “${s.source?.name ?? ""}” to see the latest copy and make changes.`,
      action: "Allow",
    };
  if (s?.error?.code === "FileProblem") {
    const at = clock(s.loadedAt);
    const copy = at === "" ? "" : ` Showing the copy from ${at}.`;
    return {
      kind: "problem",
      role: "alert",
      text: `${s.error.message}.${copy}`,
      action: "Set up again",
    };
  }
  return null;
}
