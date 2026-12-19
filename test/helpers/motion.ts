import { vi } from "vitest";

/** Stubs matchMedia so prefers-reduced-motion matches: Svelte transitions finish synchronously. Undo with vi.unstubAllGlobals(). */
export function reduceMotion(): void {
  vi.stubGlobal("matchMedia", (q: string) => ({
    media: q,
    matches: q.includes("prefers-reduced-motion"),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

/** Spies on Element.animate; happy-dom rejects `finished` on cancel, so swallow that. Undo with vi.restoreAllMocks(). */
export function spyAnimate() {
  const orig = Element.prototype.animate;
  return vi.spyOn(Element.prototype, "animate").mockImplementation(function (
    this: Element,
    ...args: Parameters<Element["animate"]>
  ) {
    const a = orig.apply(this, args);
    a.finished.catch(() => {});
    return a;
  });
}
