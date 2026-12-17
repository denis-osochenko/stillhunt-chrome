import type { StatusTone } from "../popup/status-color";
import { statusTone } from "../popup/status-color";

/** add-page HLD §5: the tone of a category (In progress, Offer, Closed; any other is quiet). */
export function categoryTone(category: string): StatusTone {
  return statusTone([{ label: "x", category }], "x") ?? "quiet";
}
