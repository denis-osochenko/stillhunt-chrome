import { vi } from "vitest";

/** Polls `callback` until it stops throwing, like `vi.waitFor`, but every 1 ms instead of every 50 ms. */
export function until<T>(
  callback: () => T | Promise<T>,
  options?: { timeout?: number; interval?: number },
): Promise<T> {
  return vi.waitFor(callback, { interval: 1, ...options });
}

/** Polls `condition` until it is true. */
export const untilTrue = (condition: () => boolean): Promise<void> =>
  until(() => {
    if (!condition()) throw new Error(`Still false: ${String(condition)}`);
  });
