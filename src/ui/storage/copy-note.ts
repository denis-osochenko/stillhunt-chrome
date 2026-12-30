import { clock } from "@/ui/shared/clock";

/** Says how old the copy on screen is, when there is one. */
export function withCopyTime(text: string, loadedAt: number | null): string {
  const at = clock(loadedAt);
  return at === "" ? text : `${text} Showing the copy from ${at}.`;
}
