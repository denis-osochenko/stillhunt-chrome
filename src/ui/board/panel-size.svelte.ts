/** board HLD §7 Panel: the placement of the card panel from the window width (PRD §7.3). */
export type PanelMode = "docked" | "overlay" | "full";

const QUERIES = {
  wide: "(min-width: 2400px)",
  docked: "(min-width: 1800px)",
  overlay: "(min-width: 900px)",
} as const;

export interface PanelSize {
  readonly mode: PanelMode;
  /** Pixels; 0 for the full-width placement. */
  readonly width: number;
  destroy(): void;
}

/** Follows the three width breakpoints through `matchMedia`; call `destroy` to stop. */
export function createPanelSize(): PanelSize {
  const lists = Object.values(QUERIES).map((q) => window.matchMedia(q));
  const read = () => lists.map((l) => l.matches);
  let state = $state(read());
  const onChange = () => (state = read());
  for (const l of lists) l.addEventListener("change", onChange);

  const mode = $derived<PanelMode>(
    state[1] ? "docked" : state[2] ? "overlay" : "full",
  );
  const width = $derived(
    mode === "full" ? 0 : mode === "overlay" ? 460 : state[0] ? 600 : 540,
  );
  return {
    get mode() {
      return mode;
    },
    get width() {
      return width;
    },
    destroy() {
      for (const l of lists) l.removeEventListener("change", onChange);
    },
  };
}
