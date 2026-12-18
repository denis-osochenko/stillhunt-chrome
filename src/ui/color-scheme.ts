/**
 * add-page HLD §5: light or dark for every extension page. The user's choice is stored in
 * storage.sync (`sh:theme`) and mirrored in localStorage for a flash-free first paint; with no
 * choice the pages follow the OS setting. Pages show it through `data-theme` on <html>.
 * board HLD §9.2: the choice may be removed (System), which means follow the OS again.
 */
import {
  STORAGE_KEYS,
  readKey,
  removeKey,
  watchKey,
  writeKey,
} from "../platform/storage";

const DARK_QUERY = "(prefers-color-scheme: dark)";

export type ColorScheme = "light" | "dark";

/** The OS preference: dark when `prefers-color-scheme: dark` matches, else light. */
function osScheme(): ColorScheme {
  return window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

/** Paints the scheme by setting `data-theme` on <html>, which the tokens key off. */
function apply(scheme: ColorScheme): void {
  document.documentElement.dataset["theme"] = scheme;
}

/** A stored value counts as a choice only when it is exactly "light" or "dark". */
function asScheme(value: unknown): ColorScheme | undefined {
  return value === "light" || value === "dark" ? value : undefined;
}

/** The localStorage mirror used for the first paint, or undefined when no choice was made. */
function readMirror(): ColorScheme | undefined {
  return asScheme(localStorage.getItem(STORAGE_KEYS.theme));
}

function writeMirror(scheme: ColorScheme): void {
  localStorage.setItem(STORAGE_KEYS.theme, scheme);
}

function clearMirror(): void {
  localStorage.removeItem(STORAGE_KEYS.theme);
}

/** The scheme in effect on this page: the stored choice, else the OS setting. */
export function currentScheme(): ColorScheme {
  const set = document.documentElement.dataset["theme"];
  return asScheme(set) ?? osScheme();
}

/**
 * Applies the choice to this page and stores it; other open extension pages follow.
 * `null` (board HLD §9.2, System) removes the stored choice and follows the OS again.
 */
export async function setScheme(scheme: ColorScheme | null): Promise<void> {
  if (scheme === null) {
    apply(osScheme());
    clearMirror();
    await removeKey("sync", STORAGE_KEYS.theme);
    return;
  }
  apply(scheme);
  writeMirror(scheme);
  await writeKey("sync", STORAGE_KEYS.theme, scheme);
}

/** The stored choice, or null when there is none (System, board HLD §9.2). */
export async function storedScheme(): Promise<ColorScheme | null> {
  const stored = await readKey<ColorScheme>("sync", STORAGE_KEYS.theme);
  return asScheme(stored) ?? null;
}

/** Call once in a page's entry before mounting: applies the choice and keeps following changes. */
export function initScheme(): void {
  const mirror = readMirror();
  // Synchronous first paint: the mirrored choice, else the OS setting, so there is no flash.
  apply(mirror ?? osScheme());

  // Follow the OS only while no choice has been made; a choice (the mirror) wins over it.
  window.matchMedia(DARK_QUERY).addEventListener("change", () => {
    if (readMirror() === undefined) apply(osScheme());
  });

  // storage.sync is the source of truth and can differ from the mirror (set on another device).
  void readKey<ColorScheme>("sync", STORAGE_KEYS.theme)
    .then((stored) => {
      if (stored === undefined) {
        // board HLD §9.2: the key was removed (System) — no choice, follow the OS.
        clearMirror();
        apply(osScheme());
        return;
      }
      const choice = asScheme(stored);
      if (choice !== undefined && choice !== mirror) {
        apply(choice);
        writeMirror(choice);
      }
    })
    .catch(() => {
      // Ignore storage errors and keep whatever is already applied.
    });

  // Another open page or device changed the choice; a removed (or invalid) value means follow OS.
  watchKey<ColorScheme>("sync", STORAGE_KEYS.theme, (value) => {
    const choice = asScheme(value);
    if (choice === undefined) {
      clearMirror();
      apply(osScheme());
      return;
    }
    apply(choice);
    writeMirror(choice);
  });
}
