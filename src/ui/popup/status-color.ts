/** add-page HLD §5: the tone of a status pill, from its label's category (branding.md Status colors). */
import { fold } from "../../tracker/keys";
import type { LabelDef } from "../../tracker/types";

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
