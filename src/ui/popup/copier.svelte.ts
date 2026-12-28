/** my-details HLD §8: the outcome of the latest copy, shown for a while. */
export const COPY_SHOWN_MS = 2000;
export const COPY_TEXT = {
  done: (name: string) => `${name} copied`,
  failed: (name: string) => `Couldn't copy ${name}`,
};

export interface CopyOutcome {
  name: string;
  ok: boolean;
}

export function createCopier(write: (text: string) => Promise<void>) {
  // Raw: every answer is a new object, so a repeated one still counts as new.
  let outcome = $state.raw<CopyOutcome | null>(null);
  let latest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  return {
    get outcome() {
      return outcome;
    },
    get text() {
      if (outcome === null) return "";
      return (outcome.ok ? COPY_TEXT.done : COPY_TEXT.failed)(outcome.name);
    },
    async copy(detail: { name: string; value: string }): Promise<void> {
      const call = ++latest;
      let ok = true;
      try {
        // Before any await: the write belongs to the click.
        await write(detail.value);
      } catch {
        ok = false;
      }
      if (call !== latest) return;
      clearTimeout(timer);
      outcome = { name: detail.name, ok };
      timer = setTimeout(() => (outcome = null), COPY_SHOWN_MS);
    },
    stop(): void {
      latest++;
      clearTimeout(timer);
    },
  };
}
