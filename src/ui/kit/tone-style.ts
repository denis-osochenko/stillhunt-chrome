import type { Tone } from "../../tracker/tone";

/**
 * add-page HLD §5: a sheet-derived tone as inline custom properties. components.css picks the
 * light or dark set by `data-theme`; without a tone nothing is set and the neutral tokens show.
 */
export function toneStyle(tone: Tone | null): string | undefined {
  if (!tone) return undefined;
  return (["light", "dark"] as const)
    .flatMap((mode) =>
      (["bg", "ink", "dot"] as const).map(
        (k) => `--tone-${k}-${mode}: ${tone[mode][k]}`,
      ),
    )
    .join("; ");
}
