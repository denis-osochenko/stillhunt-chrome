/** add-page HLD §5: the dot beside a status, in its category's accent (branding.md Status colors). */
import { fold } from "../../tracker/keys";
import type { LabelDef } from "../../tracker/types";

const MOSS = "#5E7D6E";
const ACCENT: Record<string, string> = {
  "in progress": "#B7791F",
  offer: "#2F855A",
  closed: "#718096",
};

export type StatusTone = "quiet" | "progress" | "offer" | "closed";

const TONE: Record<string, StatusTone> = {
  "in progress": "progress",
  offer: "offer",
  closed: "closed",
};

/** The tone of a label's category (any other category is quiet); null for no label. */
export function statusTone(
  labels: readonly LabelDef[],
  label: string,
): StatusTone | null {
  if (label === "") return null;
  const def = labels.find((l) => l.label === label);
  return (def && TONE[fold(def.category)]) ?? "quiet";
}

/** The accent of a label's category (Saved, Applied and any other category are moss); null for no label. */
export function statusColor(
  labels: readonly LabelDef[],
  label: string,
): string | null {
  if (label === "") return null;
  const def = labels.find((l) => l.label === label);
  return (def && ACCENT[fold(def.category)]) ?? MOSS;
}
